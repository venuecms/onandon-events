import "server-only";
import WebSocket from "ws";
import type { EventLocation, EventMode, EventUri, VenueEvent } from "./types";
import {
  deleteEvent,
  getMeta,
  loadAllEvents,
  loadEventsByTag,
  setMeta,
  trimStore,
  upsertEvent,
} from "./store";

const DEFAULT_COLLECTIONS = [
  "community.lexicon.calendar.event",
  "events.smokesignal.calendar.event",
];

function parseCollections(raw: string | undefined): string[] {
  if (!raw) return DEFAULT_COLLECTIONS;
  const out = new Set<string>();
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (v) out.add(v);
  }
  return out.size > 0 ? [...out] : DEFAULT_COLLECTIONS;
}

const COLLECTIONS = parseCollections(process.env.JETSTREAM_COLLECTIONS);
const COLLECTION_SET = new Set(COLLECTIONS);
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? "jetstream2.us-east.bsky.network";
const HISTORY_DAYS = Number(process.env.JETSTREAM_HISTORY_DAYS ?? 180);
const REPLAY_MS = Number(process.env.JETSTREAM_REPLAY_MS ?? 55_000);
const IDLE_MS = Number(process.env.JETSTREAM_IDLE_MS ?? 20_000);
const REFRESH_MS = Number(process.env.JETSTREAM_REFRESH_MS ?? 60_000);

type Replay = { promise: Promise<void>; startedAt: number };
const replayKey = "__venue_events_replay__";
type G = typeof globalThis & Record<string, Replay | undefined>;
function getInflight(): Replay | null {
  return (globalThis as G)[replayKey] ?? null;
}
function setInflight(r: Replay | null) {
  (globalThis as G)[replayKey] = r ?? undefined;
}

function toMode(value: unknown): EventMode | undefined {
  if (typeof value !== "string") return undefined;
  const tail = value.split("#").pop();
  if (tail === "inperson" || tail === "virtual" || tail === "hybrid") return tail;
  return undefined;
}

function toLocations(value: unknown): EventLocation[] {
  if (!Array.isArray(value)) return [];
  const out: EventLocation[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : undefined;
    const latitude = typeof r.latitude === "string" ? r.latitude : undefined;
    const longitude = typeof r.longitude === "string" ? r.longitude : undefined;
    if (name || latitude || longitude) out.push({ name, latitude, longitude });
  }
  return out;
}

function toUris(value: unknown): EventUri[] {
  if (!Array.isArray(value)) return [];
  const out: EventUri[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const uri = typeof r.uri === "string" ? r.uri : undefined;
    if (!uri) continue;
    out.push({ uri, name: typeof r.name === "string" && r.name ? r.name : undefined });
  }
  return out;
}

function toTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const v = raw.trim();
    if (v) out.add(v);
  }
  return [...out];
}

function toEvent(
  collection: string,
  did: string,
  rkey: string,
  cid: string | undefined,
  record: Record<string, unknown>,
): VenueEvent | null {
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
  if (!name || !createdAt) return null;
  return {
    uri: `at://${did}/${collection}/${rkey}`,
    cid,
    did,
    rkey,
    name,
    description:
      typeof record.description === "string" ? record.description : undefined,
    createdAt,
    startsAt: typeof record.startsAt === "string" ? record.startsAt : undefined,
    endsAt: typeof record.endsAt === "string" ? record.endsAt : undefined,
    mode: toMode(record.mode),
    status: typeof record.status === "string" ? record.status : undefined,
    locations: toLocations(record.locations),
    uris: toUris(record.uris),
    tags: toTags(record.tags),
    source: "atproto",
  };
}

function buildUrl(cursorUs: number): string {
  const params = COLLECTIONS.map(
    (c) => `wantedCollections=${encodeURIComponent(c)}`,
  ).join("&");
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`;
}

async function runReplay(): Promise<void> {
  const cursorMsRaw = await getMeta("lastReplayEnd");
  const cursorMs = cursorMsRaw
    ? Number(cursorMsRaw)
    : Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const cursor = cursorMs * 1000;
  const url = buildUrl(cursor);

  await new Promise<void>((resolve) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      resolve();
      return;
    }

    let lastMessageAt = Date.now();
    let latestTimeUs = 0;
    const pending: Promise<unknown>[] = [];
    const stop = async (record = true) => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      try {
        await Promise.allSettled(pending);
      } catch {
        /* ignore */
      }
      if (record) {
        const endMs =
          latestTimeUs > 0 ? Math.floor(latestTimeUs / 1000) : Date.now();
        await setMeta("lastReplayEnd", String(endMs));
        await setMeta("lastRefreshedAt", String(Date.now()));
      }
      resolve();
    };

    const hardTimer = setTimeout(() => void stop(true), REPLAY_MS);
    const idleTimer = setInterval(() => {
      if (Date.now() - lastMessageAt > IDLE_MS) {
        clearInterval(idleTimer);
        clearTimeout(hardTimer);
        void stop(true);
      }
    }, 1000);

    ws.on("error", () => {
      clearInterval(idleTimer);
      clearTimeout(hardTimer);
      void stop(false);
    });
    ws.on("close", () => {
      clearInterval(idleTimer);
      clearTimeout(hardTimer);
      void stop(false);
    });
    ws.on("message", (buf) => {
      lastMessageAt = Date.now();
      let msg: {
        did?: string;
        time_us?: number;
        kind?: string;
        commit?: {
          operation?: string;
          collection?: string;
          rkey?: string;
          cid?: string;
          record?: Record<string, unknown>;
        };
      };
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }
      if (typeof msg.time_us === "number") latestTimeUs = msg.time_us;
      if (msg.kind !== "commit") return;
      const c = msg.commit;
      if (!c || !c.collection || !COLLECTION_SET.has(c.collection)) return;
      if (!msg.did || !c.rkey) return;
      const uri = `at://${msg.did}/${c.collection}/${c.rkey}`;
      if (c.operation === "delete") {
        pending.push(deleteEvent(uri).catch(() => undefined));
        return;
      }
      if (c.operation !== "create" && c.operation !== "update") return;
      const record = c.record ?? {};
      const event = toEvent(c.collection, msg.did, c.rkey, c.cid, record);
      if (event) pending.push(upsertEvent(event).catch(() => undefined));
    });
  });

  await trimStore().catch(() => undefined);
}

function replay(): Promise<void> {
  const existing = getInflight();
  if (existing) return existing.promise;
  const promise = runReplay().finally(() => setInflight(null));
  setInflight({ promise, startedAt: Date.now() });
  return promise;
}

function sortByStart(a: VenueEvent, b: VenueEvent) {
  const now = Date.now();
  const at = a.startsAt ? new Date(a.startsAt).getTime() : Number.POSITIVE_INFINITY;
  const bt = b.startsAt ? new Date(b.startsAt).getTime() : Number.POSITIVE_INFINITY;
  const aUpcoming = at >= now;
  const bUpcoming = bt >= now;
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
  return at - bt;
}

async function ensureFresh(): Promise<void> {
  const lastRefreshedRaw = await getMeta("lastRefreshedAt");
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0;
  const stored = await loadAllEvents();
  const cold = stored.length === 0;
  const stale = Date.now() - lastRefreshed > REFRESH_MS;
  if (cold) {
    await replay();
  } else if (stale) {
    replay().catch(() => undefined);
  }
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  await ensureFresh();
  const events = await loadAllEvents();
  return events.sort(sortByStart);
}

export async function getEventsByTag(tag: string): Promise<VenueEvent[]> {
  await ensureFresh();
  const events = await loadEventsByTag(tag);
  return events.sort(sortByStart);
}

export async function addLocalEvent(event: VenueEvent): Promise<void> {
  await upsertEvent(event);
}

export async function forceReplay(): Promise<{
  ranMs: number;
  cursorMs: number | null;
  eventCount: number;
  collections: string[];
}> {
  const started = Date.now();
  await replay();
  const cursor = await getMeta("lastReplayEnd");
  const events = await loadAllEvents();
  return {
    ranMs: Date.now() - started,
    cursorMs: cursor ? Number(cursor) : null,
    eventCount: events.length,
    collections: COLLECTIONS,
  };
}

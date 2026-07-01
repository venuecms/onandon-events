import "server-only";
import WebSocket from "ws";
import type { EventLocation, EventMode, EventUri, VenueEvent } from "./types";

const COLLECTION = "community.lexicon.calendar.event";
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? "jetstream2.us-east.bsky.network";
const HISTORY_DAYS = Number(process.env.JETSTREAM_HISTORY_DAYS ?? 180);
const REPLAY_MS = Number(process.env.JETSTREAM_REPLAY_MS ?? 15_000);
const REFRESH_MS = Number(process.env.JETSTREAM_REFRESH_MS ?? 60_000);
const MAX_CACHED = Number(process.env.JETSTREAM_MAX_CACHED ?? 5000);

type Cache = {
  byUri: Map<string, VenueEvent>;
  lastReplayEnd: number;
  lastRefreshedAt: number;
  inflight: Promise<void> | null;
  localEvents: VenueEvent[];
};

const globalKey = "__venue_events_cache__";
type G = typeof globalThis & Record<string, Cache | undefined>;
function getCache(): Cache {
  const g = globalThis as G;
  const existing = g[globalKey];
  if (existing) return existing;
  const created: Cache = {
    byUri: new Map(),
    lastReplayEnd: 0,
    lastRefreshedAt: 0,
    inflight: null,
    localEvents: [],
  };
  g[globalKey] = created;
  return created;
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

function toEvent(
  did: string,
  rkey: string,
  cid: string | undefined,
  record: Record<string, unknown>,
): VenueEvent | null {
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
  if (!name || !createdAt) return null;
  return {
    uri: `at://${did}/${COLLECTION}/${rkey}`,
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
    source: "atproto",
  };
}

function trimCache(cache: Cache) {
  if (cache.byUri.size <= MAX_CACHED) return;
  const arr = Array.from(cache.byUri.values());
  const now = Date.now();
  arr.sort((a, b) => {
    const aFuture = a.startsAt ? new Date(a.startsAt).getTime() >= now : false;
    const bFuture = b.startsAt ? new Date(b.startsAt).getTime() >= now : false;
    if (aFuture !== bFuture) return aFuture ? -1 : 1;
    const at = a.startsAt ? new Date(a.startsAt).getTime() : new Date(a.createdAt).getTime();
    const bt = b.startsAt ? new Date(b.startsAt).getTime() : new Date(b.createdAt).getTime();
    return at - bt;
  });
  cache.byUri = new Map(arr.slice(0, MAX_CACHED).map((e) => [e.uri, e]));
}

function replay(cache: Cache): Promise<void> {
  if (cache.inflight) return cache.inflight;
  const cursorMs =
    cache.lastReplayEnd > 0
      ? cache.lastReplayEnd
      : Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const cursor = cursorMs * 1000;
  const url = `wss://${JETSTREAM_HOST}/subscribe?wantedCollections=${COLLECTION}&cursor=${cursor}`;

  cache.inflight = new Promise<void>((resolve) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      cache.inflight = null;
      resolve();
      return;
    }

    let lastMessageAt = Date.now();
    let latestTimeUs = 0;
    const stop = (record = true) => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (record) {
        cache.lastReplayEnd =
          latestTimeUs > 0 ? Math.floor(latestTimeUs / 1000) : Date.now();
        cache.lastRefreshedAt = Date.now();
      }
      cache.inflight = null;
      resolve();
    };

    const hardTimer = setTimeout(() => stop(true), REPLAY_MS);
    const idleTimer = setInterval(() => {
      if (Date.now() - lastMessageAt > 2000) {
        clearInterval(idleTimer);
        clearTimeout(hardTimer);
        stop(true);
      }
    }, 500);

    ws.on("error", () => {
      clearInterval(idleTimer);
      clearTimeout(hardTimer);
      stop(false);
    });
    ws.on("close", () => {
      clearInterval(idleTimer);
      clearTimeout(hardTimer);
      stop(false);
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
      if (!c || c.collection !== COLLECTION || !msg.did || !c.rkey) return;
      const uri = `at://${msg.did}/${COLLECTION}/${c.rkey}`;
      if (c.operation === "delete") {
        cache.byUri.delete(uri);
        return;
      }
      if (c.operation !== "create" && c.operation !== "update") return;
      const record = c.record ?? {};
      const event = toEvent(msg.did, c.rkey, c.cid, record);
      if (event) cache.byUri.set(uri, event);
    });
  }).then(() => {
    trimCache(getCache());
  });

  return cache.inflight;
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  const cache = getCache();
  const stale = Date.now() - cache.lastRefreshedAt > REFRESH_MS;
  const cold = cache.byUri.size === 0;
  if (cold) {
    await replay(cache);
  } else if (stale) {
    replay(cache).catch(() => undefined);
  }
  return [...cache.localEvents, ...Array.from(cache.byUri.values())].sort(
    sortByStart,
  );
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

export function addLocalEvent(event: VenueEvent) {
  const cache = getCache();
  cache.localEvents = [event, ...cache.localEvents].slice(0, 100);
}

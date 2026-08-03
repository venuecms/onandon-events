import "server-only";
import WebSocket from "ws";
import type { VenueEvent } from "./types";
import { EXTRAS_COLLECTION, extrasTargetUri, toArtists, toEvent } from "./parse";
import {
  deleteEvent,
  deleteExtras,
  getMeta,
  loadAllEvents,
  loadEventsByTag,
  setMeta,
  trimStore,
  upsertEvent,
  upsertExtras,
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
const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = Number(process.env.JETSTREAM_HISTORY_DAYS ?? 30);
const MAX_LOOKBACK_DAYS = Number(process.env.JETSTREAM_MAX_LOOKBACK_DAYS ?? 30);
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

// Choose the replay cursor (ms). Resume from the last recorded position, but
// never begin more than `maxLookbackDays` in the past. Jetstream throttles
// historical backfill (it replays the whole network's identity/account events
// alongside our sparse commits, ~hours of event-time per run), so an unbounded
// gap — a cold start or a long outage — would take days to reach the live edge
// and newly-created events would never surface. Capping the lookback trades
// deep history for freshness; on a cold start we begin `historyDays` back.
export function computeReplayCursorMs(
  storedMs: number | null,
  nowMs: number,
  historyDays: number,
  maxLookbackDays: number,
): number {
  const floor = nowMs - maxLookbackDays * DAY_MS;
  const base = storedMs ?? nowMs - historyDays * DAY_MS;
  return Math.min(Math.max(base, floor), nowMs);
}

function buildUrl(cursorUs: number): string {
  const params = [...COLLECTIONS, EXTRAS_COLLECTION]
    .map((c) => `wantedCollections=${encodeURIComponent(c)}`)
    .join("&");
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`;
}

async function runReplay(): Promise<void> {
  const cursorMsRaw = await getMeta("lastReplayEnd");
  const parsed = cursorMsRaw ? Number(cursorMsRaw) : NaN;
  const storedMs = Number.isFinite(parsed) ? parsed : null;
  const cursorMs = computeReplayCursorMs(
    storedMs,
    Date.now(),
    HISTORY_DAYS,
    MAX_LOOKBACK_DAYS,
  );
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
      if (!c || !c.collection || !msg.did || !c.rkey) return;

      if (c.collection === EXTRAS_COLLECTION) {
        // Sidecar record carrying artists for a calendar event. Deletes have
        // no record body, so they fall back to the same-rkey correlation.
        const target = extrasTargetUri(msg.did, c.rkey, c.record ?? {});
        if (c.operation === "delete") {
          pending.push(deleteExtras(target).catch(() => undefined));
        } else if (c.operation === "create" || c.operation === "update") {
          const artists = toArtists((c.record ?? {}).artists);
          pending.push(upsertExtras(target, artists).catch(() => undefined));
        }
        return;
      }

      if (!COLLECTION_SET.has(c.collection)) return;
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
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
  };
}

import "server-only";
import { createClient, type RedisClientType } from "redis";
import type { EventFilters, VenueEvent } from "./types";

const KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? "venue:v1";
const MAX_INDEXED = Number(process.env.REDIS_MAX_INDEXED ?? 5000);

const REDIS_URL = process.env.REDIS_URL;

type MemoryStore = {
  byUri: Map<string, VenueEvent>;
  tagIndex: Map<string, Set<string>>;
  meta: Record<string, string>;
};

const memoryKey = "__venue_events_memory_store__";
const clientKey = "__venue_events_redis_client__";
type G = typeof globalThis &
  Record<string, MemoryStore | Promise<RedisClientType> | undefined>;

function memory(): MemoryStore {
  const g = globalThis as G;
  const existing = g[memoryKey] as MemoryStore | undefined;
  if (existing) return existing;
  const created: MemoryStore = {
    byUri: new Map(),
    tagIndex: new Map(),
    meta: {},
  };
  g[memoryKey] = created;
  return created;
}

async function getClient(): Promise<RedisClientType | null> {
  if (!REDIS_URL) return null;
  const g = globalThis as G;
  const existing = g[clientKey] as Promise<RedisClientType> | undefined;
  if (existing) return existing;
  const pending = (async () => {
    const c: RedisClientType = createClient({ url: REDIS_URL });
    c.on("error", (err) => {
      console.error("[redis] client error", err);
    });
    await c.connect();
    return c;
  })();
  g[clientKey] = pending;
  try {
    return await pending;
  } catch (err) {
    g[clientKey] = undefined;
    throw err;
  }
}

function eventKey(uri: string) {
  return `${KEY_PREFIX}:event:${uri}`;
}
function tagKey(tag: string) {
  return `${KEY_PREFIX}:tag:${tag.toLowerCase()}`;
}
const ORDER_KEY = `${KEY_PREFIX}:events:by-start`;
const TAG_SET_KEY = `${KEY_PREFIX}:tags`;
const META_KEY = `${KEY_PREFIX}:meta`;

function normalizeTags(tags: string[] | undefined | null): string[] {
  if (!tags) return [];
  const out = new Set<string>();
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const v = t.trim();
    if (v) out.add(v);
  }
  return [...out];
}

function orderScore(e: VenueEvent): number {
  const t = e.startsAt ? new Date(e.startsAt).getTime() : NaN;
  if (Number.isFinite(t)) return t;
  const c = new Date(e.createdAt).getTime();
  return Number.isFinite(c) ? c : 0;
}

function parseEvent(raw: string | null | undefined): VenueEvent | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VenueEvent;
  } catch {
    return null;
  }
}

export async function upsertEvent(event: VenueEvent): Promise<void> {
  const tags = normalizeTags(event.tags);
  const withTags: VenueEvent = { ...event, tags };
  const score = orderScore(withTags);

  const redis = await getClient();
  if (!redis) {
    const m = memory();
    const existing = m.byUri.get(event.uri);
    if (existing) {
      for (const t of existing.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(event.uri);
      }
    }
    m.byUri.set(event.uri, withTags);
    for (const t of tags) {
      const key = t.toLowerCase();
      let set = m.tagIndex.get(key);
      if (!set) {
        set = new Set();
        m.tagIndex.set(key, set);
      }
      set.add(event.uri);
    }
    return;
  }

  const existing = parseEvent(await redis.get(eventKey(event.uri)));
  const pipe = redis.multi();
  if (existing?.tags?.length) {
    for (const t of existing.tags) {
      pipe.sRem(tagKey(t), event.uri);
    }
  }
  pipe.set(eventKey(event.uri), JSON.stringify(withTags));
  pipe.zAdd(ORDER_KEY, { score, value: event.uri });
  for (const t of tags) {
    pipe.sAdd(tagKey(t), event.uri);
    pipe.sAdd(TAG_SET_KEY, t);
  }
  await pipe.exec();
}

export async function deleteEvent(uri: string): Promise<void> {
  const redis = await getClient();
  if (!redis) {
    const m = memory();
    const existing = m.byUri.get(uri);
    if (existing) {
      for (const t of existing.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(uri);
      }
    }
    m.byUri.delete(uri);
    return;
  }
  const existing = parseEvent(await redis.get(eventKey(uri)));
  const pipe = redis.multi();
  pipe.del(eventKey(uri));
  pipe.zRem(ORDER_KEY, uri);
  if (existing?.tags?.length) {
    for (const t of existing.tags) pipe.sRem(tagKey(t), uri);
  }
  await pipe.exec();
}

export async function trimStore(): Promise<void> {
  const redis = await getClient();
  if (!redis) {
    const m = memory();
    if (m.byUri.size <= MAX_INDEXED) return;
    const arr = [...m.byUri.values()].sort(
      (a, b) => orderScore(b) - orderScore(a),
    );
    const drop = arr.slice(MAX_INDEXED);
    for (const e of drop) {
      m.byUri.delete(e.uri);
      for (const t of e.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(e.uri);
      }
    }
    return;
  }
  const size = await redis.zCard(ORDER_KEY);
  if (size <= MAX_INDEXED) return;
  const excess = size - MAX_INDEXED;
  const stale = await redis.zRange(ORDER_KEY, 0, excess - 1);
  if (!stale.length) return;
  const values = await redis.mGet(stale.map(eventKey));
  const pipe = redis.multi();
  for (let i = 0; i < stale.length; i++) {
    const uri = stale[i];
    pipe.del(eventKey(uri));
    pipe.zRem(ORDER_KEY, uri);
    const ev = parseEvent(values[i]);
    if (ev?.tags?.length) {
      for (const t of ev.tags) pipe.sRem(tagKey(t), uri);
    }
  }
  await pipe.exec();
}

export async function loadAllEvents(): Promise<VenueEvent[]> {
  const redis = await getClient();
  if (!redis) {
    return [...memory().byUri.values()];
  }
  const uris = await redis.zRange(ORDER_KEY, 0, -1, { REV: true });
  if (!uris.length) return [];
  const values = await redis.mGet(uris.map(eventKey));
  const out: VenueEvent[] = [];
  for (const v of values) {
    const parsed = parseEvent(v);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function loadEventsByTag(tag: string): Promise<VenueEvent[]> {
  const t = tag.trim();
  if (!t) return [];
  const redis = await getClient();
  if (!redis) {
    const m = memory();
    const uris = m.tagIndex.get(t.toLowerCase());
    if (!uris) return [];
    return [...uris].map((u) => m.byUri.get(u)).filter(Boolean) as VenueEvent[];
  }
  const uris = await redis.sMembers(tagKey(t));
  if (!uris.length) return [];
  const values = await redis.mGet(uris.map(eventKey));
  const out: VenueEvent[] = [];
  for (const v of values) {
    const parsed = parseEvent(v);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function searchEvents(filters: EventFilters): Promise<VenueEvent[]> {
  const base = filters.tag
    ? await loadEventsByTag(filters.tag)
    : await loadAllEvents();
  return base;
}

export async function setMeta(field: string, value: string): Promise<void> {
  const redis = await getClient();
  if (!redis) {
    memory().meta[field] = value;
    return;
  }
  await redis.hSet(META_KEY, field, value);
}

export async function getMeta(field: string): Promise<string | null> {
  const redis = await getClient();
  if (!redis) {
    return memory().meta[field] ?? null;
  }
  const v = await redis.hGet(META_KEY, field);
  return v ?? null;
}

export async function isRedisEnabled(): Promise<boolean> {
  const c = await getClient();
  return c !== null;
}

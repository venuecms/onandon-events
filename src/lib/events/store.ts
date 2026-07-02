import "server-only";
import { Redis } from "@upstash/redis";
import type { EventFilters, VenueEvent } from "./types";

const KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? "venue:v1";
const MAX_INDEXED = Number(process.env.REDIS_MAX_INDEXED ?? 5000);

const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token =
  process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

type MemoryStore = {
  byUri: Map<string, VenueEvent>;
  tagIndex: Map<string, Set<string>>;
  meta: Record<string, string>;
};

const memoryKey = "__venue_events_memory_store__";
type G = typeof globalThis & Record<string, MemoryStore | undefined>;
function memory(): MemoryStore {
  const g = globalThis as G;
  const existing = g[memoryKey];
  if (existing) return existing;
  const created: MemoryStore = {
    byUri: new Map(),
    tagIndex: new Map(),
    meta: {},
  };
  g[memoryKey] = created;
  return created;
}

const redis = url && token ? new Redis({ url, token }) : null;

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

export async function upsertEvent(event: VenueEvent): Promise<void> {
  const tags = normalizeTags(event.tags);
  const withTags: VenueEvent = { ...event, tags };
  const score = orderScore(withTags);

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

  const existing = await redis.get<VenueEvent>(eventKey(event.uri));
  const pipe = redis.pipeline();
  if (existing?.tags?.length) {
    for (const t of existing.tags) {
      pipe.srem(tagKey(t), event.uri);
    }
  }
  pipe.set(eventKey(event.uri), withTags);
  pipe.zadd(ORDER_KEY, { score, member: event.uri });
  for (const t of tags) {
    pipe.sadd(tagKey(t), event.uri);
    pipe.sadd(TAG_SET_KEY, t);
  }
  await pipe.exec();
}

export async function deleteEvent(uri: string): Promise<void> {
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
  const existing = await redis.get<VenueEvent>(eventKey(uri));
  const pipe = redis.pipeline();
  pipe.del(eventKey(uri));
  pipe.zrem(ORDER_KEY, uri);
  if (existing?.tags?.length) {
    for (const t of existing.tags) pipe.srem(tagKey(t), uri);
  }
  await pipe.exec();
}

export async function trimStore(): Promise<void> {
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
  const size = await redis.zcard(ORDER_KEY);
  if (size <= MAX_INDEXED) return;
  const excess = size - MAX_INDEXED;
  const stale: string[] = await redis.zrange(ORDER_KEY, 0, excess - 1);
  if (!stale.length) return;
  const events = await redis.mget<VenueEvent[]>(...stale.map(eventKey));
  const pipe = redis.pipeline();
  for (let i = 0; i < stale.length; i++) {
    const uri = stale[i];
    pipe.del(eventKey(uri));
    pipe.zrem(ORDER_KEY, uri);
    const ev = events[i];
    if (ev?.tags?.length) {
      for (const t of ev.tags) pipe.srem(tagKey(t), uri);
    }
  }
  await pipe.exec();
}

export async function loadAllEvents(): Promise<VenueEvent[]> {
  if (!redis) {
    return [...memory().byUri.values()];
  }
  const uris: string[] = await redis.zrange(ORDER_KEY, 0, -1, { rev: true });
  if (!uris.length) return [];
  const values = await redis.mget<VenueEvent[]>(...uris.map(eventKey));
  const out: VenueEvent[] = [];
  for (const v of values) if (v) out.push(v);
  return out;
}

export async function loadEventsByTag(tag: string): Promise<VenueEvent[]> {
  const t = tag.trim();
  if (!t) return [];
  if (!redis) {
    const m = memory();
    const uris = m.tagIndex.get(t.toLowerCase());
    if (!uris) return [];
    return [...uris].map((u) => m.byUri.get(u)).filter(Boolean) as VenueEvent[];
  }
  const uris: string[] = await redis.smembers(tagKey(t));
  if (!uris.length) return [];
  const values = await redis.mget<VenueEvent[]>(...uris.map(eventKey));
  return values.filter(Boolean) as VenueEvent[];
}

export async function searchEvents(filters: EventFilters): Promise<VenueEvent[]> {
  const base = filters.tag
    ? await loadEventsByTag(filters.tag)
    : await loadAllEvents();
  return base;
}

export async function setMeta(field: string, value: string): Promise<void> {
  if (!redis) {
    memory().meta[field] = value;
    return;
  }
  await redis.hset(META_KEY, { [field]: value });
}

export async function getMeta(field: string): Promise<string | null> {
  if (!redis) {
    return memory().meta[field] ?? null;
  }
  const v = await redis.hget<string>(META_KEY, field);
  return v ?? null;
}

export function isRedisEnabled(): boolean {
  return redis !== null;
}

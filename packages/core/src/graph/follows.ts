import { cache } from '../cache.ts'
import { eventPublisherDids, KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'
import {
  fetchFollowedAmong,
  RELATIONSHIPS_BUDGET_MS,
  RelationshipsBudgetError,
} from './appview.ts'

// Per-viewer, so not cache.ts (which holds reads that are the same for every viewer).

const FOLLOWED_TTL_SECONDS = 600

// Circuit breaker: without it every render re-pays the appview round trips.
const FAILED_TTL_SECONDS = 60

// Stored like a failure: otherwise a persistently slow appview adds its budget to every render.
const SLOW_PAUSE_SECONDS = 15

// Must clear MAX_EVENT_PUBLISHERS DIDs (~70KB); a refused entry means no cache for that viewer.
const MAX_ENTRY_BYTES = 128 * 1024

// Own client: the store's queues commands indefinitely while it reconnects.
const REDIS_TIMEOUT_MS = 250
const getFollowsRedisClient = failFastRedisClient('follows')

const FOLLOWS_CACHE_VERSION = 'v2'

function followsKey(viewerDid: string): string {
  return `${KEY_PREFIX}:followed-publishers:${FOLLOWS_CACHE_VERSION}:${viewerDid}`
}

async function withTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('follows cache timeout')),
      REDIS_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export type CachedFollowed = { dids: string[] } | { failed: true }

function parseCached(raw: string): CachedFollowed | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    if ((value as { failed?: unknown }).failed === true) return { failed: true }
    const { dids } = value as { dids?: unknown }
    if (!Array.isArray(dids)) return null
    if (dids.some((did) => typeof did !== 'string')) return null
    return { dids: dids as string[] }
  } catch {
    return null
  }
}

async function readCached(viewerDid: string): Promise<CachedFollowed | null> {
  try {
    const raw = await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        return redis ? redis.get(followsKey(viewerDid)) : null
      })(),
    )
    return typeof raw === 'string' ? parseCached(raw) : null
  } catch (error) {
    console.error('[follows] read failed', error)
    return null
  }
}

// Awaited: a serverless function may freeze the moment it responds.
async function writeCached(
  viewerDid: string,
  value: CachedFollowed,
  ttlSeconds = 'failed' in value ? FAILED_TTL_SECONDS : FOLLOWED_TTL_SECONDS,
): Promise<void> {
  try {
    const raw = JSON.stringify(value)
    if (Buffer.byteLength(raw) > MAX_ENTRY_BYTES) return
    await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        if (!redis) return
        await redis.set(followsKey(viewerDid), raw, { EX: ttlSeconds })
      })(),
    )
  } catch (error) {
    console.error('[follows] write failed', error)
  }
}

// An empty list is a store mid-backfill, not an answer worth holding.
function loadPublishers(): Promise<string[]> {
  return cache({
    type: 'eventPublishers',
    params: [],
    keep: (found) => found.length > 0,
    fetch: eventPublisherDids,
  })
}

function fetchFollowedPublishers(
  viewerDid: string,
  dids: string[],
): Promise<Set<string>> {
  return fetchFollowedAmong(
    viewerDid,
    dids,
    undefined,
    undefined,
    RELATIONSHIPS_BUDGET_MS,
  )
}

export type FollowedPublisherDeps = {
  loadPublishers: typeof loadPublishers
  fetchFollowedAmong: typeof fetchFollowedPublishers
  readCached: typeof readCached
  writeCached: typeof writeCached
}

const inFlight = new Map<string, Promise<string[]>>()

// In front of redis because a slow redis reads as a miss, and a miss is the
// whole appview fan-out. A full map is cleared outright.
const MAX_MEMORY_ENTRIES = 1000

// Short because the entry carries no expiry of its own: a full TTL would
// let an answer read at second 599 be served to second 1199.
const STORED_MEMORY_TTL_SECONDS = 30
const memory = new Map<string, { value: CachedFollowed; expiresAtMs: number }>()

function readMemory(viewerDid: string): CachedFollowed | null {
  const hit = memory.get(viewerDid)
  if (!hit) return null
  if (hit.expiresAtMs <= Date.now()) {
    memory.delete(viewerDid)
    return null
  }
  return hit.value
}

function writeMemory(
  viewerDid: string,
  value: CachedFollowed,
  ttlSeconds = 'failed' in value ? FAILED_TTL_SECONDS : FOLLOWED_TTL_SECONDS,
): void {
  const now = Date.now()
  for (const [did, entry] of memory) {
    if (entry.expiresAtMs <= now) memory.delete(did)
  }
  if (memory.size >= MAX_MEMORY_ENTRIES) memory.clear()
  memory.set(viewerDid, { value, expiresAtMs: now + ttlSeconds * 1000 })
}

export function resetFollowsMemory(): void {
  memory.clear()
}

// Throws when the check fails and nothing was cached: "unknown", not "follows nobody".
export function loadFollowedPublishers(
  viewerDid: string,
  deps: FollowedPublisherDeps = {
    loadPublishers,
    fetchFollowedAmong: fetchFollowedPublishers,
    readCached,
    writeCached,
  },
): Promise<string[]> {
  const pending = inFlight.get(viewerDid)
  if (pending) return pending
  const load = resolveFollowedPublishers(viewerDid, deps).finally(() => {
    inFlight.delete(viewerDid)
  })
  inFlight.set(viewerDid, load)
  return load
}

// For callers that only decorate: never launches the fan-out, which would
// cache nothing if the function froze before the write.
export async function cachedFollowedPublishers(
  viewerDid: string,
  read: typeof readCached = readCached,
): Promise<string[] | null> {
  const remembered = readMemory(viewerDid)
  if (remembered && !('failed' in remembered)) return remembered.dids
  const cached = await read(viewerDid)
  if (!cached || 'failed' in cached) return null
  writeMemory(viewerDid, cached, STORED_MEMORY_TTL_SECONDS)
  return cached.dids
}

async function resolveFollowedPublishers(
  viewerDid: string,
  deps: FollowedPublisherDeps,
): Promise<string[]> {
  const remembered = readMemory(viewerDid)
  if (remembered && !('failed' in remembered)) return remembered.dids
  const cached = await deps.readCached(viewerDid)
  if (cached && 'failed' in cached) {
    // Inside the backoff window: the entry stops re-asking, it doesn't invent an answer.
    throw new Error('followed publishers unavailable')
  }
  if (cached) {
    writeMemory(viewerDid, cached, STORED_MEMORY_TTL_SECONDS)
    return cached.dids
  }
  // Only after the redis read: another instance may have written a real answer since.
  if (remembered) throw new Error('followed publishers unavailable')
  // Outside the backoff: a store hiccup must not arm the appview's breaker.
  const publishers = await deps.loadPublishers()
  // Not cached: an empty store is mid-backfill, not a fact about this viewer.
  if (publishers.length === 0) return []
  let dids: string[]
  try {
    dids = [...(await deps.fetchFollowedAmong(viewerDid, publishers))]
  } catch (error) {
    const pause =
      error instanceof RelationshipsBudgetError
        ? SLOW_PAUSE_SECONDS
        : FAILED_TTL_SECONDS
    writeMemory(viewerDid, { failed: true }, pause)
    await deps.writeCached(viewerDid, { failed: true }, pause)
    throw error
  }
  // An empty answer is cached: "follows nobody who puts on events" is stable.
  writeMemory(viewerDid, { dids })
  await deps.writeCached(viewerDid, { dids })
  return dids
}

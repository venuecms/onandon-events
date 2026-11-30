import { cache } from '../cache.ts'
import { eventPublisherDids, KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'
import { background, detach } from '../utils.ts'
import {
  fetchFollowedAmong,
  RELATIONSHIPS_BUDGET_MS,
  RelationshipsBudgetError,
} from './appview.ts'

// Per-viewer, so not cache.ts (which holds reads that are the same for every viewer).

// Within this window a stored answer is served as-is; past it the answer is
// still served but a detached refresh is launched: blocking the render on
// the appview fan-out is what made For You slow.
const FOLLOWED_FRESH_SECONDS = 600

// How long a stale answer may keep serving if no refresh lands.
const FOLLOWED_TTL_SECONDS = 24 * 60 * 60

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

// Beside the answer, not on it: a failure written over the main key would
// displace a serveable stale answer for the whole backoff.
function backoffKey(viewerDid: string): string {
  return `${KEY_PREFIX}:followed-publishers:${FOLLOWS_CACHE_VERSION}:backoff:${viewerDid}`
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

export type CachedFollowed =
  { dids: string[]; fetchedAt?: number } | { failed: true }

function parseCached(raw: string): CachedFollowed | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    if ((value as { failed?: unknown }).failed === true) return { failed: true }
    const { dids, fetchedAt } = value as { dids?: unknown; fetchedAt?: unknown }
    if (!Array.isArray(dids)) return null
    if (dids.some((did) => typeof did !== 'string')) return null
    return {
      dids: dids as string[],
      // An entry from before the stamp existed reads as stale, never as fresh.
      ...(typeof fetchedAt === 'number' ? { fetchedAt } : {}),
    }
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
    if (typeof raw !== 'string') return null
    const parsed = parseCached(raw)
    // An entry that exists but does not parse would otherwise sit for the
    // whole TTL, read as a miss by everyone and refused by the NX breaker.
    if (parsed === null) detach(dropCached(viewerDid))
    return parsed
  } catch (error) {
    console.error('[follows] read failed', error)
    return null
  }
}

async function dropCached(viewerDid: string): Promise<void> {
  try {
    await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        if (redis) await redis.del(followsKey(viewerDid))
      })(),
    )
  } catch (error) {
    console.error('[follows] drop failed', error)
  }
}

// Awaited: a serverless function may freeze the moment it responds.
async function writeCached(
  viewerDid: string,
  value: CachedFollowed,
  ttlSeconds = 'failed' in value ? FAILED_TTL_SECONDS : FOLLOWED_TTL_SECONDS,
): Promise<void> {
  try {
    const raw = JSON.stringify(
      'failed' in value ? value : { dids: value.dids, fetchedAt: Date.now() },
    )
    if (Buffer.byteLength(raw) > MAX_ENTRY_BYTES) {
      // A stale entry the fresh answer can no longer replace must not stay.
      await dropCached(viewerDid)
      return
    }
    await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        if (!redis) return
        // NX for failures: a miss can be a spurious read timeout, and the
        // breaker must never displace an answer the key still holds.
        await redis.set(
          followsKey(viewerDid),
          raw,
          'failed' in value ? { EX: ttlSeconds, NX: true } : { EX: ttlSeconds },
        )
      })(),
    )
  } catch (error) {
    console.error('[follows] write failed', error)
  }
}

async function readBackoff(viewerDid: string): Promise<boolean> {
  try {
    return await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        return redis ? (await redis.exists(backoffKey(viewerDid))) > 0 : false
      })(),
    )
  } catch (error) {
    console.error('[follows] backoff read failed', error)
    return false
  }
}

async function writeBackoff(
  viewerDid: string,
  pauseSeconds: number,
): Promise<void> {
  try {
    await withTimeout(
      (async () => {
        const redis = await getFollowsRedisClient()
        if (!redis) return
        await redis.set(backoffKey(viewerDid), '1', { EX: pauseSeconds })
      })(),
    )
  } catch (error) {
    console.error('[follows] backoff write failed', error)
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
  readBackoff: typeof readBackoff
  writeBackoff: typeof writeBackoff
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
  ttlSeconds = 'failed' in value ? FAILED_TTL_SECONDS : FOLLOWED_FRESH_SECONDS,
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
    readBackoff,
    writeBackoff,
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
// cache nothing if the function froze before the write. With no refresh hook,
// a stale answer here reads as a miss, as the old hard expiry made it.
export async function cachedFollowedPublishers(
  viewerDid: string,
  read: typeof readCached = readCached,
): Promise<string[] | null> {
  const remembered = readMemory(viewerDid)
  if (remembered && !('failed' in remembered)) return remembered.dids
  const cached = await read(viewerDid)
  if (!cached || 'failed' in cached) return null
  const fresh =
    cached.fetchedAt !== undefined &&
    Date.now() - cached.fetchedAt <= FOLLOWED_FRESH_SECONDS * 1000
  if (!fresh) return null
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
    // A remembered failure is the backoff; the answer must not shorten it.
    if (!remembered) writeMemory(viewerDid, cached, STORED_MEMORY_TTL_SECONDS)
    const fresh =
      cached.fetchedAt !== undefined &&
      Date.now() - cached.fetchedAt <= FOLLOWED_FRESH_SECONDS * 1000
    if (!fresh && !remembered) revalidateFollowed(viewerDid, deps)
    return cached.dids
  }
  // Only after the redis read: another instance may have written a real answer since.
  if (remembered) throw new Error('followed publishers unavailable')
  const dids = await fanOut(viewerDid, deps, (pause) =>
    deps.writeCached(viewerDid, { failed: true }, pause),
  )
  // Not cached: an empty store is mid-backfill, not a fact about this viewer.
  if (dids === null) return []
  // An empty answer is cached: "follows nobody who puts on events" is stable.
  writeMemory(viewerDid, { dids })
  await deps.writeCached(viewerDid, { dids })
  return dids
}

// Null when the store has no publishers to ask about.
async function fanOut(
  viewerDid: string,
  deps: FollowedPublisherDeps,
  shareFailure: (pauseSeconds: number) => Promise<void>,
): Promise<string[] | null> {
  // Outside the handler: a store hiccup must not arm the appview's breaker.
  const publishers = await deps.loadPublishers()
  if (publishers.length === 0) return null
  try {
    return [...(await deps.fetchFollowedAmong(viewerDid, publishers))]
  } catch (error) {
    const pause =
      error instanceof RelationshipsBudgetError
        ? SLOW_PAUSE_SECONDS
        : FAILED_TTL_SECONDS
    writeMemory(viewerDid, { failed: true }, pause)
    await shareFailure(pause)
    throw error
  }
}

const revalidating = new Set<string>()

// Detached: the render serves the stale answer it already has. A failure arms
// the in-process backoff and the sidecar key — never the main key, which
// still holds the serveable answer.
function revalidateFollowed(
  viewerDid: string,
  deps: FollowedPublisherDeps,
): void {
  if (revalidating.has(viewerDid)) return
  revalidating.add(viewerDid)
  const refreshing = (async () => {
    // Off the render path, so this read costs no request anything. It is what
    // keeps a fleet of fresh instances from re-asking a failing appview.
    if (await deps.readBackoff(viewerDid)) {
      // Remembered so the next stale reads skip even this check — but never
      // over an answer, which a later spurious miss would turn into a throw.
      if (!readMemory(viewerDid))
        writeMemory(viewerDid, { failed: true }, FAILED_TTL_SECONDS)
      return
    }
    const dids = await fanOut(viewerDid, deps, (pause) =>
      deps.writeBackoff(viewerDid, pause),
    )
    if (dids === null) return
    writeMemory(viewerDid, { dids })
    await deps.writeCached(viewerDid, { dids })
  })().finally(() => {
    revalidating.delete(viewerDid)
  })
  background(refreshing)
}

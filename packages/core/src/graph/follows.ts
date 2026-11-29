import { cache } from '../cache.ts'
import { eventPublisherDids, KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'
import {
  fetchFollowedAmong,
  RELATIONSHIPS_BUDGET_MS,
  RelationshipsBudgetError,
} from './appview.ts'

// "Which of the people putting on events does this viewer follow on Bluesky?" —
// the one question the feed's friend-published leg needs, with a per-viewer
// cache in front of it. Asked in this direction because the other has no exact
// answer: atproto has no bulk "all my follows" call, so enumerating a viewer's
// follows is a serial walk whose length a stranger sets. Not cache.ts, which is
// for reads that are the same for every viewer.

// A follow made elsewhere reaches the feed within this, plus the in-process
// window below.
const FOLLOWED_TTL_SECONDS = 600

// The circuit breaker: without it every For You render and filter keystroke
// re-pays the appview round trips with no backoff. Short, because it is a guess
// about a moment rather than about the account.
const FAILED_TTL_SECONDS = 60

// The pause after a batch that ran out of budget rather than failing. Much
// shorter than a hard failure's, but stored like one: unstored, a persistently
// slow appview would add that budget to every render rather than one per pause.
const SLOW_PAUSE_SECONDS = 15

// Has to clear the largest legitimate value — MAX_EVENT_PUBLISHERS DIDs, some
// 70KB — because refusing an entry here means no cache at all for that viewer.
const MAX_ENTRY_BYTES = 128 * 1024

// A slow redis must not cost more than the appview calls it stands in for. Its
// own client, for the reason cache.ts documents: the store's client queues
// commands indefinitely while it reconnects.
const REDIS_TIMEOUT_MS = 250

// Weighed against the appview fan-out a miss costs, not against the command
// deadline: a second spent on the handshake is the cheaper of the two.
const CONNECT_BUDGET_MS = 1_000

// What cachedFollowedPublishers waits instead, its miss costing nothing: the
// caller simply does not decorate. Nothing there is worth a handshake.
const WARM_ONLY_CONNECT_BUDGET_MS = 25
const getFollowsRedisClient = failFastRedisClient('follows', CONNECT_BUDGET_MS)

// Bump when the stored shape changes incompatibly.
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

// The followed publishers as stored, or the record of a check that failed.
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

// Redis trouble is never this read's failure: the appview answers without it.
async function readCached(
  viewerDid: string,
  connectBudgetMs?: number,
): Promise<CachedFollowed | null> {
  try {
    // Taken before the clock starts, so the handshake is held to its own
    // budget rather than eating the command's.
    const redis = await getFollowsRedisClient(connectBudgetMs)
    const raw = redis
      ? await withTimeout(redis.get(followsKey(viewerDid)))
      : null
    return typeof raw === 'string' ? parseCached(raw) : null
  } catch (error) {
    console.error('[follows] read failed', error)
    return null
  }
}

// Awaited rather than deferred, like cache.ts: a serverless function may freeze
// the moment it responds.
async function writeCached(
  viewerDid: string,
  value: CachedFollowed,
  ttlSeconds = 'failed' in value ? FAILED_TTL_SECONDS : FOLLOWED_TTL_SECONDS,
): Promise<void> {
  try {
    const raw = JSON.stringify(value)
    if (Buffer.byteLength(raw) > MAX_ENTRY_BYTES) return
    const redis = await getFollowsRedisClient()
    if (!redis) return
    await withTimeout(redis.set(followsKey(viewerDid), raw, { EX: ttlSeconds }))
  } catch (error) {
    console.error('[follows] write failed', error)
  }
}

// The store's publisher list, through the public cache: the same question for
// every viewer. `keep` follows cache.ts's rule — an empty list is a store
// mid-backfill, not an answer worth holding.
function loadPublishers(): Promise<string[]> {
  return cache({
    type: 'eventPublishers',
    params: [],
    keep: (found) => found.length > 0,
    fetch: eventPublisherDids,
  })
}

// The whole-batch budget is this caller's, not the appview module's default:
// this is the many-chunk batch on the For You critical path, where the activity
// column's walk is a chunk or two and wants its full per-chunk deadline.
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

// Concurrent misses for one viewer share one resolution, the way cache.ts's
// inFlight map does: the page's two feed reads ask this milliseconds apart.
const inFlight = new Map<string, Promise<string[]>>()

// The same answers in this process, the layer cache.ts keeps in front of redis
// for the same reason: a redis slower than REDIS_TIMEOUT_MS reads as a miss,
// and a miss here is the whole appview fan-out on the critical path. Bounded,
// and expired entries go on the way in. A flood drops the lot, which costs one
// extra batch per viewer where holding every DID the instance has ever served
// costs memory for the life of the process.
const MAX_MEMORY_ENTRIES = 1000

// How long a *stored* answer is held in this process. Much shorter than the
// stored TTL, because the entry carries no expiry of its own: a fresh full TTL
// would let an answer read at second 599 be served to second 1199.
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

// The accounts `viewerDid` follows on Bluesky that have an event on. Exact over
// the batch it asks about: a DID missing from the answer is one the viewer does
// not follow, rather than one a budget never reached. Past MAX_EVENT_PUBLISHERS
// a publisher is dropped before this is ever asked, which nothing here can
// tell. Throws when the check fails and nothing was cached — "unknown", not
// "follows nobody".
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

// The warm answer alone, or null when there is none, for the callers that only
// decorate with these DIDs: launching the fan-out and not waiting for it pays
// the appview and caches nothing, since the function may freeze before the
// write. This process's own copy counts as warm and is read first: a redis
// slower than REDIS_TIMEOUT_MS would otherwise hide an answer this instance
// already has.
export async function cachedFollowedPublishers(
  viewerDid: string,
  read: typeof readCached = readCached,
): Promise<string[] | null> {
  const remembered = readMemory(viewerDid)
  if (remembered && !('failed' in remembered)) return remembered.dids
  const cached = await read(viewerDid, WARM_ONLY_CONNECT_BUDGET_MS)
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
    // Inside the backoff window. Thrown rather than answered empty: the entry
    // exists to stop re-asking, not to invent an answer.
    throw new Error('followed publishers unavailable')
  }
  if (cached) {
    // Kept in this process too, the way cache.ts's readThrough remembers a
    // stored answer: otherwise the memory layer only holds what this instance
    // resolved itself, and a slow redis still costs the full fan-out.
    writeMemory(viewerDid, cached, STORED_MEMORY_TTL_SECONDS)
    return cached.dids
  }
  // Nothing stored, so a failure this process remembers stands in for it —
  // checked only here, after the read, because another instance may have
  // written a real answer since.
  if (remembered) throw new Error('followed publishers unavailable')
  // Outside the backoff below: a store hiccup is not the appview's failure, and
  // arming the appview's breaker for it would keep the leg off for a minute
  // after Postgres recovered.
  const publishers = await deps.loadPublishers()
  // Returned without caching, unlike every other answer here: an empty store is
  // mid-backfill or just-trimmed, not a fact about this viewer.
  if (publishers.length === 0) return []
  let dids: string[]
  try {
    dids = [...(await deps.fetchFollowedAmong(viewerDid, publishers))]
  } catch (error) {
    // Both remembered as a failure, on their own clocks: a batch that ran out
    // of budget gets the short pause, anything else the full backoff.
    const pause =
      error instanceof RelationshipsBudgetError
        ? SLOW_PAUSE_SECONDS
        : FAILED_TTL_SECONDS
    writeMemory(viewerDid, { failed: true }, pause)
    await deps.writeCached(viewerDid, { failed: true }, pause)
    throw error
  }
  // An empty answer is cached too, unlike cache.ts's falsy rule: "follows
  // nobody who puts on events" is a real and stable answer for a new account.
  writeMemory(viewerDid, { dids })
  await deps.writeCached(viewerDid, { dids })
  return dids
}

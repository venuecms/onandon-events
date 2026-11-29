import { createHash } from 'node:crypto'
import { KEY_PREFIX } from './events/store.ts'
import { failFastRedisClient } from './redis.ts'

// Read-through cache for public event reads, adapted from venue-platform's
// packages/api/src/utils/cache: an in-process layer in front of a shared one,
// falling through to the fetch. Redis replaces Cloudflare KV here.
//
// Only for answers that are the same for every viewer. Nothing session-scoped
// may pass through this: the entries are shared across viewers and instances.
//
// Postgres stays the store. Redis only keeps recent API responses, so an entry
// is one bounded response and never a stand-in for the event rows themselves.

export const CACHE_TTL_SECONDS = 120

// A slow redis must cost a read this much at most, once connected. Its own
// client, because the store's queues commands indefinitely while it reconnects.
const REDIS_TIMEOUT_MS = 250

// A read barely waits for the handshake: a miss costs it one Postgres read, so
// a cold instance does better going to the store and letting the connection
// warm than waiting.
const READ_CONNECT_BUDGET_MS = 25

// What waits instead: a write, the entry being what every *other* instance
// reads instead of Postgres; and a read whose miss is not a query. Shorter than
// the per-viewer caches' second, because for those a miss is a walk of a
// stranger's repo where here it is a query that takes milliseconds.
const WAIT_CONNECT_BUDGET_MS = 500

// The two types whose miss is not a query: a geocode is a request to a free
// geocoder against a one-a-second ceiling, and venue news is an appview feed
// read whose failure the rail shows as degraded rather than as no posts. These
// reads wait where the rest do not.
const WAITING_READ_TYPES: ReadonlySet<CacheType> = new Set<CacheType>([
  'geocode',
  'venueNews',
])

const getCacheRedisClient = failFastRedisClient('cache', READ_CONNECT_BUDGET_MS)

// A default feed page fits; a very large response stays in memory and the CDN
// rather than taking up shared memory for two minutes.
const MAX_REMOTE_ENTRY_BYTES = 128 * 1024

// Keys carry free-text search terms, so the in-process layer needs a bound.
// Expired entries are otherwise only replaced when their own key is read again.
const MEMORY_MAX_ENTRIES = 200

// Bump when a cached payload's shape changes incompatibly.
//
// v2: the `onboarding` payload's starter packs carry `titleKey` and
// `descriptionKey` where they used to carry `title` and `description`. Without
// a bump, an entry from the previous deploy stays servable for its TTL and the
// welcome screen reads `pack.titleKey` as undefined.
const CACHE_VERSION = 'v2'

export type CacheType =
  | 'event'
  | 'eventPublishers'
  | 'facetOptions'
  | 'feedPage'
  // An address lookup. Public, and the entry is what keeps a repeated compose
  // from being repeated traffic at a free geocoder — for this cache's own TTL
  // and no longer, which is short against how rarely a coordinate changes but
  // is the one every type here shares.
  | 'geocode'
  | 'followCandidates'
  | 'mapEvents'
  | 'onboarding'
  | 'venueEvents'
  | 'venueNews'

// The expiry travels with the entry, so copying one from redis into memory
// cannot restart its clock and serve it for longer than the TTL.
type Entry = { expiresAt: number; data: unknown }

const memCache = new Map<string, Entry>()
const inFlight = new Map<string, Promise<unknown>>()

// Object keys are sorted so the same filters always make the same key,
// whichever order they were built in.
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonicalize(item)]),
  )
}

function getCacheKey(type: CacheType, params: unknown[]): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(canonicalize(params)))
    .digest('hex')
    .slice(0, 32)
  return `${KEY_PREFIX}:cache:${CACHE_VERSION}:${type}:${hash}`
}

function remember(key: string, entry: Entry): void {
  memCache.delete(key)
  memCache.set(key, entry)
  if (memCache.size <= MEMORY_MAX_ENTRIES) return
  const oldest = memCache.keys().next()
  if (!oldest.done) memCache.delete(oldest.value)
}

async function withTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('redis cache timeout')),
      REDIS_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function readRemote(
  key: string,
  connectBudgetMs: number,
): Promise<Entry | null> {
  try {
    // Taken before the clock starts, so the handshake is held to its own budget
    // rather than eating the command's.
    const redis = await getCacheRedisClient(connectBudgetMs)
    const raw = redis ? await withTimeout(redis.get(key)) : null
    if (typeof raw !== 'string') return null
    const entry = JSON.parse(raw) as Entry
    return entry.expiresAt > Date.now() ? entry : null
  } catch (error) {
    console.error('[cache] read failed', error)
    return null
  }
}

// Awaited rather than deferred: it only happens on a miss, which has just paid
// for a Postgres read, and a serverless function may freeze once it responds.
async function writeRemote(key: string, entry: Entry): Promise<void> {
  try {
    const raw = JSON.stringify(entry)
    if (Buffer.byteLength(raw) > MAX_REMOTE_ENTRY_BYTES) return
    const redis = await getCacheRedisClient(WAIT_CONNECT_BUDGET_MS)
    if (redis) await withTimeout(redis.set(key, raw, { EX: CACHE_TTL_SECONDS }))
  } catch (error) {
    console.error('[cache] write failed', error)
  }
}

async function readThrough<T>(
  key: string,
  fetch: () => Promise<T>,
  keep: (data: NonNullable<T>) => boolean,
  remote: boolean,
  connectBudgetMs: number,
): Promise<T> {
  const stored = remote ? await readRemote(key, connectBudgetMs) : null
  if (stored) {
    remember(key, stored)
    return stored.data as T
  }
  const data = await fetch()
  // Falsy is never cached, so an event that lands a moment after a miss is
  // found by the next read.
  if (Boolean(data) && keep(data as NonNullable<T>)) {
    const entry = { expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000, data }
    remember(key, entry)
    if (remote) await writeRemote(key, entry)
  }
  return data
}

// `keep` rejects answers that must not outlive this request, such as an empty
// store that ingestion may fill seconds from now. `remote: false` keeps an
// answer out of redis, for reads with too many distinct keys to be worth sharing
// there. Concurrent misses on one instance share a single fetch.
export async function cache<T>({
  type,
  params = [],
  fetch,
  keep = () => true,
  remote = true,
}: {
  type: CacheType
  params?: unknown[]
  fetch: () => Promise<T>
  keep?: (data: NonNullable<T>) => boolean
  remote?: boolean
}): Promise<T> {
  const key = getCacheKey(type, params)
  const memory = memCache.get(key)
  if (memory && memory.expiresAt > Date.now()) return memory.data as T

  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>

  const connectBudgetMs = WAITING_READ_TYPES.has(type)
    ? WAIT_CONNECT_BUDGET_MS
    : READ_CONNECT_BUDGET_MS
  const load = readThrough(key, fetch, keep, remote, connectBudgetMs).finally(
    () => {
      inFlight.delete(key)
    },
  )
  inFlight.set(key, load)
  return load
}

import { createHash } from 'node:crypto'
import { KEY_PREFIX } from './events/store.ts'
import { failFastRedisClient } from './redis.ts'

// Only for answers that are the same for every viewer: entries are shared
// across viewers and instances.

export const CACHE_TTL_SECONDS = 120

// Its own client, because the store's queues commands indefinitely while reconnecting.
const REDIS_TIMEOUT_MS = 250
const getCacheRedisClient = failFastRedisClient('cache')

const MAX_REMOTE_ENTRY_BYTES = 128 * 1024

// Keys carry free-text search terms, so the in-process layer needs a bound.
const MEMORY_MAX_ENTRIES = 200

// Bump when a cached payload's shape changes incompatibly.
const CACHE_VERSION = 'v2'

export type CacheType =
  | 'event'
  | 'eventPublishers'
  | 'facetOptions'
  | 'feedPage'
  | 'geocode'
  | 'followCandidates'
  | 'mapEvents'
  | 'onboarding'
  | 'venueEvents'
  | 'venueNews'

// The expiry travels with the entry, so copying it into memory can't restart its clock.
type Entry = { expiresAt: number; data: unknown }

const memCache = new Map<string, Entry>()
const inFlight = new Map<string, Promise<unknown>>()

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

async function readRemote(key: string): Promise<Entry | null> {
  try {
    const read = async () => {
      const redis = await getCacheRedisClient()
      return redis ? redis.get(key) : null
    }
    const raw = await withTimeout(read())
    if (typeof raw !== 'string') return null
    const entry = JSON.parse(raw) as Entry
    return entry.expiresAt > Date.now() ? entry : null
  } catch (error) {
    console.error('[cache] read failed', error)
    return null
  }
}

// Awaited: a serverless function may freeze once it responds.
async function writeRemote(key: string, entry: Entry): Promise<void> {
  try {
    const raw = JSON.stringify(entry)
    if (Buffer.byteLength(raw) > MAX_REMOTE_ENTRY_BYTES) return
    const write = async () => {
      const redis = await getCacheRedisClient()
      if (redis) await redis.set(key, raw, { EX: CACHE_TTL_SECONDS })
    }
    await withTimeout(write())
  } catch (error) {
    console.error('[cache] write failed', error)
  }
}

async function readThrough<T>(
  key: string,
  fetch: () => Promise<T>,
  keep: (data: NonNullable<T>) => boolean,
  remote: boolean,
): Promise<T> {
  const stored = remote ? await readRemote(key) : null
  if (stored) {
    remember(key, stored)
    return stored.data as T
  }
  const data = await fetch()
  // Falsy is never cached, so an event landing just after a miss is found next read.
  if (Boolean(data) && keep(data as NonNullable<T>)) {
    const entry = { expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000, data }
    remember(key, entry)
    if (remote) await writeRemote(key, entry)
  }
  return data
}

// `keep` rejects answers that must not outlive this request (e.g. an empty store
// ingestion may fill). `remote: false` keeps high-cardinality keys out of redis.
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

  const load = readThrough(key, fetch, keep, remote).finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, load)
  return load
}

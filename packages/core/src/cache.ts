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

/** A check a caller may not have to pay for: resolved only where it decides a write. */
export type ShareCheck = boolean | (() => Promise<boolean>)

function resolveShare(check: ShareCheck): boolean | Promise<boolean> {
  return typeof check === 'function' ? check() : check
}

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

function paramsHash(params: unknown[]): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(params)))
    .digest('hex')
    .slice(0, 32)
}

function getCacheKey(type: CacheType, params: unknown[]): string {
  return `${KEY_PREFIX}:cache:${CACHE_VERSION}:${type}:${paramsHash(params)}`
}

function rememberIn<TValue>(
  map: Map<string, TValue>,
  key: string,
  value: TValue,
  max: number,
): void {
  map.delete(key)
  map.set(key, value)
  if (map.size <= max) return
  const oldest = map.keys().next()
  if (!oldest.done) map.delete(oldest.value)
}

function remember(key: string, entry: Entry): void {
  rememberIn(memCache, key, entry, MEMORY_MAX_ENTRIES)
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

// Reads a shareable key whatever the admission says of the write: an entry can
// only be there if a page we admitted wrote it, so a cursor refused over its
// own admission still reads its page back for free.
async function readThrough<T>(
  key: string,
  fetch: () => Promise<T>,
  keep: (data: NonNullable<T>) => boolean,
  share: (data: NonNullable<T>) => boolean,
  shared: ShareCheck,
): Promise<T> {
  const stored = shared === false ? null : await readRemote(key)
  if (stored) {
    remember(key, stored)
    return stored.data as T
  }
  const data = await fetch()
  // Falsy is never cached, so an event landing just after a miss is found next read.
  if (Boolean(data) && keep(data as NonNullable<T>)) {
    const entry = { expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000, data }
    remember(key, entry)
    if (share(data as NonNullable<T>) && (await resolveShare(shared))) {
      await writeRemote(key, entry)
    }
  }
  return data
}

// `keep` rejects answers that must not outlive this request (e.g. an empty
// store ingestion may fill); `share` rejects ones this instance may remember
// but must not write where every instance reads them. `shared: false` is a key
// outside the space we issue (cache-admission.ts): the bounded in-process layer
// still answers and coalesces it, redis never sees it. A `shared` thunk is
// called only where it decides a write, so an answer this instance already
// remembers pays nothing for the check behind it.
export async function cache<T>({
  type,
  params = [],
  shared = true,
  fetch,
  keep = () => true,
  share = () => true,
}: {
  type: CacheType
  params?: unknown[]
  shared?: ShareCheck
  fetch: () => Promise<T>
  keep?: (data: NonNullable<T>) => boolean
  share?: (data: NonNullable<T>) => boolean
}): Promise<T> {
  const key = getCacheKey(type, params)
  const memory = memCache.get(key)
  if (memory && memory.expiresAt > Date.now()) return memory.data as T

  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>

  const load = readThrough(key, fetch, keep, share, shared).finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, load)
  return load
}

// A cursor is client-written, so a forged one that parses would cache a full
// page of its own under a key no viewer asks for twice. Only the cursors our
// own answers handed out are admitted: a first page needs none, and each page
// announces the cursor it mints for the next.
//
// A marker outlives the entry that minted it, because a cursor does: the page
// handing it out can be served until its own entry expires, and the viewer
// reading that page takes longer still to ask for the next one.
const ISSUED_TTL_SECONDS = CACHE_TTL_SECONDS * 2
// `remote` is whether the other instances were told, so a failed write is
// retried rather than remembered as done — but not on every request, or a
// redis that is slow rather than gone puts its timeout in front of each page.
const ANNOUNCE_RETRY_MS = 5_000

type Issued = { expiresAt: number; remote: boolean; retryAt: number }

const issued = new Map<string, Issued>()
const ISSUED_MAX_ENTRIES = 1000
const ISSUED_MARKER = '1'

function issuedKey(params: unknown[]): string {
  return `${KEY_PREFIX}:cache:${CACHE_VERSION}:issued:${paramsHash(params)}`
}

function issuedLocally(key: string): Issued | undefined {
  const entry = issued.get(key)
  return entry && entry.expiresAt > Date.now() ? entry : undefined
}

async function writeIssued(key: string): Promise<boolean> {
  try {
    const write = async () => {
      const redis = await getCacheRedisClient()
      if (!redis) return false
      await redis.set(key, ISSUED_MARKER, { EX: ISSUED_TTL_SECONDS })
      return true
    }
    return await withTimeout(write())
  } catch (error) {
    console.error('[cache] announce failed', error)
    return false
  }
}

// `when` is checked after the local memo, so a cursor this instance already
// announced costs nothing to announce again.
export async function announceIssued(
  params: unknown[],
  when: ShareCheck = true,
): Promise<void> {
  const key = issuedKey(params)
  const known = issuedLocally(key)
  if (known && (known.remote || Date.now() < known.retryAt)) return
  if (!(await resolveShare(when))) return
  // Remembered even when the write fails: this instance did issue the cursor,
  // and only telling the others is left to retry.
  const remote = await writeIssued(key)
  const now = Date.now()
  rememberIn(
    issued,
    key,
    {
      expiresAt: now + ISSUED_TTL_SECONDS * 1000,
      remote,
      retryAt: now + ANNOUNCE_RETRY_MS,
    },
    ISSUED_MAX_ENTRIES,
  )
}

export async function wasIssued(params: unknown[]): Promise<boolean> {
  const key = issuedKey(params)
  if (issuedLocally(key)) return true
  try {
    const read = async () => {
      const redis = await getCacheRedisClient()
      return redis ? redis.get(key) : null
    }
    // The marker's own value, so a client answering a missing key with anything
    // but null cannot open the gate.
    if ((await withTimeout(read())) !== ISSUED_MARKER) return false
    // Remembered, or an instance that minted none of the cursors it is asked
    // for reads the marker again on every page of every scroll.
    const now = Date.now()
    rememberIn(
      issued,
      key,
      {
        expiresAt: now + ISSUED_TTL_SECONDS * 1000,
        remote: true,
        retryAt: now + ANNOUNCE_RETRY_MS,
      },
      ISSUED_MAX_ENTRIES,
    )
    return true
  } catch (error) {
    console.error('[cache] issued read failed', error)
    return false
  }
}

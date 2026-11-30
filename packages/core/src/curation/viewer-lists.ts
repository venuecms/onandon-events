import { randomUUID } from 'node:crypto'
import { KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'
import { background } from '../utils.ts'

// Not cache.ts, which is shared by every viewer. No in-process layer either:
// invalidateSubjects only reaches redis, so a memory copy would outlive a save.

// Entries older than this are still served, but kick a background re-walk:
// blocking a page view on the PDS is what made For You slow.
const FRESH_MS = 120_000

// How long a stale entry may keep answering if no revalidation lands; the
// viewer's own writes invalidate, so only another device's writes wait this long.
const TTL_SECONDS = 24 * 60 * 60

// Past this the answer is not stored: it would crowd a cache shared with public reads.
const MAX_ENTRY_BYTES = 256 * 1024

// A save leaves this barrier behind for long enough to outlive any walk that
// began before it, on whichever instance that walk runs.
const SAVED_BARRIER_TTL_SECONDS = 600

const REDIS_TIMEOUT_MS = 250
const getListsRedisClient = failFastRedisClient('viewer-lists')

const CACHE_VERSION = 'v1'

export function subjectsKey(viewerDid: string, collection: string): string {
  return `${KEY_PREFIX}:viewer-subjects:${CACHE_VERSION}:${collection}:${viewerDid}`
}

async function withTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('viewer lists cache timeout')),
      REDIS_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export type SubjectsCacheDeps = {
  readCached: (key: string) => Promise<string | null>
  writeCached: (key: string, raw: string, ttlSeconds: number) => Promise<void>
  dropCached: (key: string) => Promise<void>
}

const redisDeps: SubjectsCacheDeps = {
  readCached: async (key) => {
    const redis = await getListsRedisClient()
    return redis ? redis.get(key) : null
  },
  writeCached: async (key, raw, ttlSeconds) => {
    const redis = await getListsRedisClient()
    if (!redis) return
    await redis.set(key, raw, { EX: ttlSeconds })
  },
  dropCached: async (key) => {
    const redis = await getListsRedisClient()
    if (!redis) return
    await redis.del(key)
  },
}

type StoredSubjects = { subjects: string[]; fetchedAt: number | null }

function parseSubjects(raw: string): StoredSubjects | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    const { subjects, fetchedAt } = value as {
      subjects?: unknown
      fetchedAt?: unknown
    }
    if (!Array.isArray(subjects)) return null
    if (subjects.some((s) => typeof s !== 'string')) return null
    return {
      subjects: subjects as string[],
      // Entries from before the stamp existed read as stale, never as fresh.
      fetchedAt: typeof fetchedAt === 'number' ? fetchedAt : null,
    }
  } catch {
    return null
  }
}

const inFlight = new Map<string, Promise<string[]>>()

// Bumped by every save, so a walk begun before it never stores its pre-save
// answer. Compare-only: concurrent walks can't displace each other's claim.
// The value is also the save's time, which is what lets old entries be pruned.
const generations = new Map<string, number>()

// Entries this old only matter to a walk still in flight since before them,
// and no walk lives an hour. Pruning early fails safe: a walk whose entry is
// gone reads generation 0, mismatches, and skips its store.
const GENERATIONS_RETENTION_MS = 60 * 60 * 1000

const revalidating = new Map<string, Promise<string[]>>()

function generationOf(key: string): number {
  return generations.get(key) ?? 0
}

export function subjectsGenerationCount(): number {
  return generations.size
}

export function resetSubjectsCache(): void {
  inFlight.clear()
  generations.clear()
  revalidating.clear()
}

export function cachedSubjects(
  viewerDid: string,
  collection: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps = redisDeps,
): Promise<string[]> {
  const key = subjectsKey(viewerDid, collection)
  const pending = inFlight.get(key)
  if (pending) return pending
  // Captured before any await, so a save landing anywhere in this read's
  // lifetime bars it from storing.
  const generation = generationOf(key)
  const resolving = resolveSubjects(key, load, deps, generation).finally(() => {
    // Identity-checked: an invalidation mid-walk may have replaced the entry.
    if (inFlight.get(key) === resolving) inFlight.delete(key)
  })
  inFlight.set(key, resolving)
  return resolving
}

async function resolveSubjects(
  key: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps,
  generation: number,
): Promise<string[]> {
  const stored = await readStored(key, deps)
  if (stored) {
    const fresh =
      stored.fetchedAt !== null && Date.now() - stored.fetchedAt <= FRESH_MS
    if (!fresh) revalidate(key, load, deps, generation)
    return stored.subjects
  }
  return walkAndStore(key, load, deps, generation)
}

// In the background: the response must not wait on the PDS for a list it
// already has.
function revalidate(
  key: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps,
  generation: number,
): void {
  if (revalidating.has(key)) return
  const walking: Promise<string[]> = background(
    walkAndStore(key, load, deps, generation).finally(() => {
      if (revalidating.get(key) === walking) revalidating.delete(key)
    }),
  )
  revalidating.set(key, walking)
}

async function walkAndStore(
  key: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps,
  generation: number,
): Promise<string[]> {
  const barrier = await readBarrier(key, deps)
  // Failures are not cached, or a recovered PDS would go unused.
  const subjects = await load()
  if (generationOf(key) !== generation) return subjects
  await writeStored(key, subjects, deps)
  // A changed barrier is a save that landed mid-walk or mid-write; its list
  // must not stay stored. The generation covers this process's saves even
  // when redis is down.
  if (
    generationOf(key) !== generation ||
    barrierChanged(barrier, await readBarrier(key, deps))
  ) {
    await dropStored(key, deps)
  }
  return subjects
}

// An unreadable barrier matches anything: dropping on a blip would hold the
// cache empty for every read after a save, and a save that truly landed
// mid-walk still removes the entry with its own drop.
function barrierChanged(before: BarrierRead, after: BarrierRead): boolean {
  if (before === BARRIER_UNREADABLE || after === BARRIER_UNREADABLE)
    return false
  return before !== after
}

async function readStored(
  key: string,
  deps: SubjectsCacheDeps,
): Promise<StoredSubjects | null> {
  try {
    const raw = await withTimeout(deps.readCached(key))
    return typeof raw === 'string' ? parseSubjects(raw) : null
  } catch (error) {
    console.error('[viewer-lists] read failed', error)
    return null
  }
}

// Awaited: a serverless function may freeze the moment it responds.
async function writeStored(
  key: string,
  subjects: string[],
  deps: SubjectsCacheDeps,
): Promise<void> {
  try {
    const raw = JSON.stringify({ subjects, fetchedAt: Date.now() })
    if (Buffer.byteLength(raw) > MAX_ENTRY_BYTES) {
      // The answer outgrew the cap: the smaller stale entry must not stay
      // pinned, serving a wrong list it can never catch up to.
      await withTimeout(deps.dropCached(key))
      return
    }
    await withTimeout(deps.writeCached(key, raw, TTL_SECONDS))
  } catch (error) {
    console.error('[viewer-lists] write failed', error)
  }
}

function barrierKey(key: string): string {
  return `${key}:saved`
}

const BARRIER_UNREADABLE = Symbol('barrier unreadable')
type BarrierRead = string | null | typeof BARRIER_UNREADABLE

async function readBarrier(
  key: string,
  deps: SubjectsCacheDeps,
): Promise<BarrierRead> {
  try {
    const raw = await withTimeout(deps.readCached(barrierKey(key)))
    return typeof raw === 'string' ? raw : null
  } catch (error) {
    console.error('[viewer-lists] barrier read failed', error)
    return BARRIER_UNREADABLE
  }
}

async function writeBarrier(
  key: string,
  token: string,
  deps: SubjectsCacheDeps,
): Promise<void> {
  try {
    await withTimeout(
      deps.writeCached(barrierKey(key), token, SAVED_BARRIER_TTL_SECONDS),
    )
  } catch (error) {
    console.error('[viewer-lists] barrier write failed', error)
  }
}

async function dropStored(key: string, deps: SubjectsCacheDeps): Promise<void> {
  try {
    await withTimeout(deps.dropCached(key))
  } catch (error) {
    console.error('[viewer-lists] drop failed', error)
  }
}

// Called by the writes themselves so no call site can forget it.
export async function invalidateSubjects(
  viewerDid: string,
  collection: string,
  deps: SubjectsCacheDeps = redisDeps,
): Promise<void> {
  const key = subjectsKey(viewerDid, collection)
  const now = Date.now()
  for (const [staleKey, bumpedAt] of generations) {
    if (now - bumpedAt > GENERATIONS_RETENTION_MS) generations.delete(staleKey)
  }
  // Before the drop, so an in-flight walk is barred even if the drop fails.
  // Monotonic per key: two saves in one millisecond must still differ.
  generations.set(key, Math.max(now, generationOf(key) + 1))
  inFlight.delete(key)
  // Before the drop too: a frozen instance must not drop without the barrier.
  await writeBarrier(key, randomUUID(), deps)
  await dropStored(key, deps)
}

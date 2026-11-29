import { KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'

// Not cache.ts, which is shared by every viewer. No in-process layer either:
// invalidateSubjects only reaches redis, so a memory copy would outlive a save.

// Short because invalidation is best-effort.
const TTL_SECONDS = 120

// Past this the answer is not stored: it would crowd a cache shared with public reads.
const MAX_ENTRY_BYTES = 256 * 1024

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
  writeCached: (key: string, raw: string) => Promise<void>
  dropCached: (key: string) => Promise<void>
}

const redisDeps: SubjectsCacheDeps = {
  readCached: async (key) => {
    const redis = await getListsRedisClient()
    return redis ? redis.get(key) : null
  },
  writeCached: async (key, raw) => {
    const redis = await getListsRedisClient()
    if (!redis) return
    await redis.set(key, raw, { EX: TTL_SECONDS })
  },
  dropCached: async (key) => {
    const redis = await getListsRedisClient()
    if (!redis) return
    await redis.del(key)
  },
}

function parseSubjects(raw: string): string[] | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    const { subjects } = value as { subjects?: unknown }
    if (!Array.isArray(subjects)) return null
    if (subjects.some((s) => typeof s !== 'string')) return null
    return subjects as string[]
  } catch {
    return null
  }
}

const inFlight = new Map<string, Promise<string[]>>()

// The walk allowed to store for a key. A save mid-walk drops the token, so the
// walk's pre-save answer is never cached.
const tokens = new Map<string, object>()

export function resetSubjectsCache(): void {
  inFlight.clear()
  tokens.clear()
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
  const token = {}
  tokens.set(key, token)
  const resolving = resolveSubjects(key, load, deps, token).finally(() => {
    // Identity-checked: an invalidation mid-walk may have replaced the entry.
    if (inFlight.get(key) === resolving) inFlight.delete(key)
    if (tokens.get(key) === token) tokens.delete(key)
  })
  inFlight.set(key, resolving)
  return resolving
}

async function resolveSubjects(
  key: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps,
  token: object,
): Promise<string[]> {
  const stored = await readStored(key, deps)
  if (stored) return stored
  // Failures are not cached, or a recovered PDS would go unused.
  const subjects = await load()
  if (tokens.get(key) !== token) return subjects
  await writeStored(key, subjects, deps)
  // Rechecked: an invalidation during the write would otherwise leave the
  // pre-write list stored for the whole TTL.
  if (tokens.get(key) !== token) await dropStored(key, deps)
  return subjects
}

async function readStored(
  key: string,
  deps: SubjectsCacheDeps,
): Promise<string[] | null> {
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
    const raw = JSON.stringify({ subjects })
    if (Buffer.byteLength(raw) > MAX_ENTRY_BYTES) return
    await withTimeout(deps.writeCached(key, raw))
  } catch (error) {
    console.error('[viewer-lists] write failed', error)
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
  // Before the drop, so an in-flight walk is barred even if the drop fails.
  tokens.delete(key)
  inFlight.delete(key)
  await dropStored(key, deps)
}

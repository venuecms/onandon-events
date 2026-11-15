import { KEY_PREFIX } from '../events/store.ts'
import { failFastRedisClient } from '../redis.ts'

// The viewer's bookmark and follow collections, cached per viewer.
//
// Reading one means paginating that collection out of the viewer's PDS — a
// serial walk of up to MAX_PAGES round trips whose length a stranger sets
// (curation.ts). All three For You server fns need both collections, every
// call: one landing render fires the payload, the Earlier page and (once a
// filter is on) the filtered read, so a single page load paid six walks, and a
// filter edit or a scroll page paid two more. Nothing about those answers
// changes between them.
//
// Not cache.ts, which is for answers shared by every viewer. The layering is
// graph/follows.ts's, for the same reason it has one: a redis slower than the
// timeout below reads as a miss, and a miss here is the whole walk again.

// Short, because this is a viewer's own data and the invalidation below is
// best-effort: it bounds how long a save made in another client — or one whose
// invalidation lost redis — stays invisible. Long enough that a browsing burst
// (render, scroll, a dozen filter edits) walks once.
const TTL_SECONDS = 120

// How long a stored answer is held in this process. Shorter than the stored
// TTL because the entry carries no expiry of its own, so a full window here
// would let an answer read at second 119 be served to second 239.
const MEMORY_TTL_SECONDS = 30

// A flood must not pin every viewer this instance has served for the life of
// the process.
const MAX_MEMORY_ENTRIES = 1000

// Past this an entry stays in memory only. A 5000-bookmark repo (the page cap)
// is some 400KB of at:// uris, and holding that for every viewer would crowd a
// cache shared with the public event reads. Memory alone still collapses the
// concurrent walks, which is most of the win.
const MAX_ENTRY_BYTES = 256 * 1024

const REDIS_TIMEOUT_MS = 250
const getListsRedisClient = failFastRedisClient('viewer-lists')

// Bump when the stored shape changes incompatibly.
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

const memory = new Map<string, { subjects: string[]; expiresAtMs: number }>()

function readMemory(key: string): string[] | null {
  const hit = memory.get(key)
  if (!hit) return null
  if (hit.expiresAtMs <= Date.now()) {
    memory.delete(key)
    return null
  }
  return hit.subjects
}

function writeMemory(key: string, subjects: string[]): void {
  const now = Date.now()
  for (const [k, entry] of memory) {
    if (entry.expiresAtMs <= now) memory.delete(k)
  }
  if (memory.size >= MAX_MEMORY_ENTRIES) memory.clear()
  memory.set(key, { subjects, expiresAtMs: now + MEMORY_TTL_SECONDS * 1000 })
}

export function resetSubjectsMemory(): void {
  memory.clear()
  inFlight.clear()
  tokens.clear()
}

// Concurrent misses for one viewer share one walk. The layer that matters most
// here: a landing render fires its three feed reads within milliseconds of each
// other, so this alone turns six walks into two even with redis down.
const inFlight = new Map<string, Promise<string[]>>()

// Identity of the walk currently allowed to write for a key. A save made while
// a walk is already in flight would otherwise be undone by it: the walk reads
// the collection as it was before the write, invalidateSubjects clears the
// cache, and the walk then stores its pre-save answer for the whole TTL. A walk
// whose token has been dropped still answers its own callers — it is only
// barred from caching.
const tokens = new Map<string, object>()

export function cachedSubjects(
  viewerDid: string,
  collection: string,
  load: () => Promise<string[]>,
  deps: SubjectsCacheDeps = redisDeps,
): Promise<string[]> {
  const key = subjectsKey(viewerDid, collection)
  const remembered = readMemory(key)
  if (remembered) return Promise.resolve(remembered)
  const pending = inFlight.get(key)
  if (pending) return pending
  const token = {}
  tokens.set(key, token)
  const resolving = resolveSubjects(key, load, deps, token).finally(() => {
    // Identity-checked: an invalidation mid-walk already replaced these, and
    // deleting blindly would drop the newer walk's entries.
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
  if (stored) {
    if (tokens.get(key) === token) writeMemory(key, stored)
    return stored
  }
  // A failure propagates uncached: the callers already degrade the page on it,
  // and remembering it would keep a recovered PDS unused.
  const subjects = await load()
  if (tokens.get(key) !== token) return subjects
  writeMemory(key, subjects)
  await writeStored(key, subjects, deps)
  return subjects
}

// Cache trouble is never this read's failure: the PDS answers without it.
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

// Awaited rather than deferred, like cache.ts: a serverless function may freeze
// the moment it responds.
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

// Called by the writes in curation.ts rather than by their callers, so no new
// call site can forget and leave the viewer looking at their own stale saves.
export async function invalidateSubjects(
  viewerDid: string,
  collection: string,
  deps: SubjectsCacheDeps = redisDeps,
): Promise<void> {
  const key = subjectsKey(viewerDid, collection)
  // First and unconditionally: a shared drop that throws must still leave this
  // process reading through to the PDS.
  memory.delete(key)
  inFlight.delete(key)
  // Bars whatever walk is in flight from caching the list it read before this
  // write landed.
  tokens.delete(key)
  try {
    await withTimeout(deps.dropCached(key))
  } catch (error) {
    console.error('[viewer-lists] drop failed', error)
  }
}

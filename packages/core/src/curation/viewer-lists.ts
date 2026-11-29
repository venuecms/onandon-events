import { redisUrl } from '../config.ts'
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
// Not cache.ts, which is for answers shared by every viewer.
//
// Deliberately *without* the in-process layer graph/follows.ts keeps: this is
// the viewer's own state, and invalidateSubjects can only reach redis. A copy
// held in one instance's memory would outlive a save made through another, and
// the refetch that save triggers can land on either — an unpressed star right
// after pressing it, which is the bug use-save-toggle.ts exists to avoid. The
// in-flight map below collapses the concurrent page-load fan-out without
// holding anything past the walk.

// Short, because the invalidation below is best-effort: it bounds how long a
// save made in another client — or one whose invalidation lost redis — stays
// invisible. Long enough that a browsing burst (render, scroll, a dozen filter
// edits) walks once.
const TTL_SECONDS = 120

// Past this the answer is not stored at all. A 5000-bookmark repo (the page
// cap) is some 400KB of at:// uris, and holding that per viewer would crowd a
// cache shared with the public event reads.
const MAX_ENTRY_BYTES = 256 * 1024

const REDIS_TIMEOUT_MS = 250

// What the handshake is weighed against is not the deadline above but the walk
// a miss costs: a second spent connecting is far cheaper than paginating the
// collection out of the PDS.
const CONNECT_BUDGET_MS = 1_000

// A drop is worth more waiting than a read: losing a read is a slow page, where
// losing a drop is a wrong one for the whole TTL above. It sits in a save's
// response, which has already paid a write to the viewer's PDS.
const DROP_CONNECT_BUDGET_MS = 2_000
const getListsRedisClient = failFastRedisClient(
  'viewer-lists',
  CONNECT_BUDGET_MS,
)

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

// Each operation owes its own deadline, which is why none is wrapped in one
// below: a deadline spanning the whole of one would cover the lazy handshake
// the redis implementation starts.
export type SubjectsCacheDeps = {
  readCached: (key: string) => Promise<string | null>
  writeCached: (key: string, raw: string) => Promise<void>
  // Answers whether the key is now gone, so a drop that never reached redis is
  // not mistaken for one that did.
  dropCached: (key: string) => Promise<boolean>
}

const redisDeps: SubjectsCacheDeps = {
  readCached: async (key) => {
    const redis = await getListsRedisClient()
    return redis ? withTimeout(redis.get(key)) : null
  },
  writeCached: async (key, raw) => {
    const redis = await getListsRedisClient()
    if (!redis) return
    await withTimeout(redis.set(key, raw, { EX: TTL_SECONDS }))
  },
  dropCached: async (key) => {
    const redis = await getListsRedisClient(DROP_CONNECT_BUDGET_MS)
    if (redis) {
      await withTimeout(redis.del(key))
      return true
    }
    // With no redis configured nothing was stored to begin with, so the entry
    // is as gone as it can be. Only a redis we have and could not reach leaves
    // one behind.
    return redisUrl() === undefined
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

// Concurrent misses for one viewer share one walk: a landing render fires its
// three feed reads within milliseconds of each other, so this turns six walks
// into two even with redis down.
const inFlight = new Map<string, Promise<string[]>>()

// Identity of the walk currently allowed to store for a key. A save made while
// a walk is already in flight would otherwise be undone by it: the walk reads
// the collection as it was before the write, invalidateSubjects clears the
// cache, and the walk then stores its pre-save answer for the whole TTL. A walk
// whose token has been dropped still answers its own callers — it is only
// barred from caching.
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
  if (stored) return stored
  // A failure propagates uncached: the callers already degrade the page on it,
  // and remembering it would keep a recovered PDS unused.
  const subjects = await load()
  if (tokens.get(key) !== token) return subjects
  await writeStored(key, subjects, deps)
  // Checked again, because the write is not instant: an invalidation that
  // landed during it dropped a key this call then re-created, and without this
  // the pre-write list would be served for the whole TTL.
  if (tokens.get(key) !== token) await dropStored(key, deps)
  return subjects
}

// Cache trouble is never this read's failure: the PDS answers without it.
async function readStored(
  key: string,
  deps: SubjectsCacheDeps,
): Promise<string[] | null> {
  try {
    const raw = await deps.readCached(key)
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
    await deps.writeCached(key, raw)
  } catch (error) {
    console.error('[viewer-lists] write failed', error)
  }
}

// The one operation here whose failure is worth a line even when redis is
// simply absent: everything else degrades to a slower answer, where a lost drop
// leaves the viewer looking at a list they have already changed.
async function dropStored(key: string, deps: SubjectsCacheDeps): Promise<void> {
  try {
    if (!(await deps.dropCached(key))) {
      console.error('[viewer-lists] drop skipped, no redis', key)
    }
  } catch (error) {
    console.error('[viewer-lists] drop failed', error)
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
  // Before the drop: a walk in flight must be barred from storing the list it
  // read before this write, whether or not the drop itself succeeds.
  tokens.delete(key)
  inFlight.delete(key)
  await dropStored(key, deps)
}

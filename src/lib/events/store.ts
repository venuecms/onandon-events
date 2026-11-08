import '@tanstack/react-start/server-only'
import { createClient } from 'redis'
import type { RedisClientType } from 'redis'
import {
  activityMember,
  activityScore,
  derivePostActivity,
  deriveRsvpActivity,
  membersForUris,
  parseActivityEntry,
  postedMembersFor,
  rsvpMembersFor,
} from '#/lib/activity/derive'
import { getDb } from '#/lib/db/client'
import {
  pgAddKnownRepos,
  pgDeleteEvent,
  pgDeleteExtras,
  pgDeleteVenuePresence,
  pgMarkRepoSynced,
  pgSetEventCid,
  pgSetMeta,
  pgSetRepoState,
  pgSetVenuePresence,
  pgTrimEvents,
  pgUpsertEvents,
  pgUpsertExtras,
} from '#/lib/db/writes'
import {
  pgCountEvents,
  pgDidsWithEvents,
  pgDidsWithExtras,
  pgExistingEventUris,
  pgFacetCandidateEvents,
  pgGetMeta,
  pgGetRepoState,
  pgGetRepoStates,
  pgGetVenuePresence,
  pgGetVenuePresences,
  pgKnownRepos,
  pgHasPlottableEvents,
  pgLoadMapEvents,
  pgRepoSweepCandidates,
  pgRepoSyncTimes,
  pgLoadAllEvents,
  pgLoadEventByUris,
  pgLoadCardEventsByDids,
  pgLoadCardEventsInScope,
  pgLoadArtistsInScope,
  pgLoadTagsInScope,
  pgLoadFollowCandidates,
  pgLoadCardEventsByUris,
  pgLoadEventIdentityByUris,
  pgLoadEventLocationsByUris,
  pgLoadEventUrisByDids,
  pgLoadEventsByUris,
  pgLoadFeedPage,
  pgLoadModes,
  pgLoadVenueEventsPage,
} from '#/lib/db/reads'
import type {
  EventIdentityFields,
  EventLocations,
  FollowCandidateRow,
  MapEventsRead,
} from '#/lib/db/reads'
import type { DbClient } from '#/lib/db/migrations'
import { environmentKey } from '#/lib/redis'
import { envNumber, hasExtras, ingestCutoffMs } from './parse'
import type { ExtrasTarget } from './parse'
import type { ActivityEntry } from '#/lib/activity/types'
import type { RsvpStatus } from '#/lib/rsvp/types'
import type {
  CardEvent,
  EventExtras,
  EventFilters,
  LeanEvent,
  VenueEvent,
} from './types'

// The event store's entry points. Postgres holds the events (VEN-972); what
// is left in redis after VEN-980 deleted the redis event leg is exactly the
// small, hot, genuinely cache-shaped state: the people-activity log, the
// rsvp/post refs that let a bodyless delete commit find the members it has
// to drop, and the cross-instance ingest lease. Auth sessions live in redis
// too, through their own module, as does the read-through cache of public event
// reads (src/lib/cache.ts).
//
// So there is one store per question and no switch: the event readers and
// writers below resolve a database and hand off to db/reads.ts and
// db/writes.ts, and the social/lease paths resolve a redis client (or the
// in-process memory twin, for a dev box with no redis). A database is
// required — the redis/memory fallback for events went with the leg, because
// two code paths for every read, one of which production never takes, is
// where the VEN-971 bugs lived.

const MAX_ACTIVITY = envNumber(process.env.REDIS_MAX_ACTIVITY, 500)

const REDIS_URL = process.env.REDIS_URL

// Server-only module, so a plain env read is safe here (unlike the key
// helpers that once had to stay client-bundle-safe for the parity gate).
const BASE_KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'venue:v1'
export const KEY_PREFIX = environmentKey(BASE_KEY_PREFIX)

// People-activity (RSVPs, posts), capacity-capped at MAX_ACTIVITY.
const SOCIAL_ACTIVITY_KEY = `${KEY_PREFIX}:activity:social`

// Maps an actor's RSVP record to its subject event uri, so deletes and
// retargets (which carry no record body) can find the log members to drop.
function rsvpKey(actor: string, rkey: string) {
  return `${KEY_PREFIX}:rsvp:${actor}:${rkey}`
}

// Maps an actor's post record to the exact social-log member its upsert
// stored. Unlike the RSVP ref (subject uri, members re-derived per kind),
// this holds the member itself: posted members carry the text snippet, so
// an edit or bodyless delete could not reconstruct the string to ZREM.
function postKey(actor: string, rkey: string) {
  return `${KEY_PREFIX}:post:${actor}:${rkey}`
}

// The redis-side state of this module, and all of it: the social log plus the
// two ref families. The memory twin exists so a dev box without redis still
// runs; it is a faithful model of the zset (identical members re-score, the
// oldest falls off past the capacity bound) rather than a second
// implementation of the semantics.
type MemoryStore = {
  // Mirror the redis social-activity zset: serialized entry → score, so
  // re-adding an identical member updates its score instead of duplicating.
  socialActivity: Map<string, number>
  // Mirrors the redis rsvp ref keys: `${actor}\u0000${rkey}` → subject uri,
  // so a delete (which carries no record body) can find the members to drop.
  rsvpRefs: Map<string, string>
  // Mirrors the redis post ref keys: same composite key → the exact
  // social-log member the post's upsert stored (members carry the snippet,
  // so they can't be re-derived from a bodyless delete commit).
  postRefs: Map<string, string>
}

// Exported so tests inject and clean up the exact seams this module reads
// instead of re-typing the strings (the DB_SEAM_KEY pattern in db/client.ts).
export const MEMORY_SEAM_KEY = '__venue_events_memory_store__'
export const REDIS_SEAM_KEY = '__venue_events_redis_client__'
type G = typeof globalThis &
  Record<string, MemoryStore | Promise<RedisClientType> | undefined>

function memory(): MemoryStore {
  const g = globalThis as G
  const existing = g[MEMORY_SEAM_KEY] as MemoryStore | undefined
  if (existing) return existing
  const created: MemoryStore = {
    socialActivity: new Map(),
    rsvpRefs: new Map(),
    postRefs: new Map(),
  }
  g[MEMORY_SEAM_KEY] = created
  return created
}

export async function getRedisClient(): Promise<RedisClientType | null> {
  if (!REDIS_URL) return null
  const g = globalThis as G
  const existing = g[REDIS_SEAM_KEY] as Promise<RedisClientType> | undefined
  if (existing) return existing
  const pending = (async () => {
    const c: RedisClientType = createClient({ url: REDIS_URL })
    c.on('error', (err) => {
      console.error('[redis] client error', err)
    })
    await c.connect()
    return c
  })()
  g[REDIS_SEAM_KEY] = pending
  try {
    return await pending
  } catch (err) {
    g[REDIS_SEAM_KEY] = undefined
    throw err
  }
}

// The event store's connection. A null answer from getDb() means
// DATABASE_URL is unset (or the test seam vanished mid-call), which is not a
// state this module can serve: Postgres holds the events, and the redis leg
// that used to answer without one was deleted in VEN-980. Surfaced as a
// configuration error rather than quietly reading as an empty store, which
// would look to the ingest pipeline exactly like a network with no events.
async function requireDb(): Promise<DbClient> {
  const db = await getDb()
  if (!db) {
    throw new Error('DATABASE_URL must be set: Postgres is the event store')
  }
  return db
}

// The serving horizon every read and the trim share (see horizonClause in
// db/reads.ts): the same cutoff pgTrimEvents deletes by, taken at call time
// exactly as the trim takes it — the deletes only run at the sweep's
// cadence, so between sweeps the reads are what keep aged rows out of
// answers.
function servingCutoffMs(): number {
  return ingestCutoffMs(Date.now())
}

function normalizeTags(tags: string[] | undefined | null): string[] {
  if (!tags) return []
  const out = new Set<string>()
  for (const t of tags) {
    if (typeof t !== 'string') continue
    const v = t.trim()
    if (v) out.add(v)
  }
  return [...out]
}

// The event record and its extras sidecar live in disjoint rows and are
// never merged at write time. Both sides may arrive in any order (or
// concurrently) during replay; because their writes touch different tables
// there is no read-modify-write race, and the readers recombine them with a
// join on (did, rkey).
export async function upsertEvent(event: VenueEvent): Promise<void> {
  return upsertEvents([event])
}

export async function upsertEvents(events: VenueEvent[]): Promise<void> {
  if (!events.length) return
  // Dedupe within the batch (last write wins) so one URI reaches the upsert
  // once, with its tags already normalized into the stored payload.
  const byUri = new Map<string, VenueEvent>()
  for (const event of events) {
    byUri.set(event.uri, { ...event, tags: normalizeTags(event.tags) })
  }
  const db = await requireDb()
  // Failures propagate: the backfill stamps a repo's rev only after a walk
  // whose upserts all succeeded, so a swallowed failure inside a walk would
  // become a *permanent* gap behind a rev-skip.
  await pgUpsertEvents(db, [...byUri.values()])
}

// The activity feed's candidate read (VEN-869): the whole social zset,
// newest-first. Whole, not a fixed page: the viewer's follow graph filters
// these after the read, and a page sized before scoping would let one
// network-wide RSVP burst starve a follower's feed. Bounded by the log's
// own write-time MAX_ACTIVITY cap. Entries are not joined to events here:
// the log may reference events that were since deleted or aged out, and
// the read path drops those at hydration instead of the store scanning
// members on every event removal.
export async function loadSocialActivity(): Promise<ActivityEntry[]> {
  const redis = await getRedisClient()
  let raw: Array<{ value: string; score: number }>
  if (redis) {
    raw = await redis.zRangeWithScores(SOCIAL_ACTIVITY_KEY, 0, -1, {
      REV: true,
    })
  } else {
    const m = memory()
    raw = [...m.socialActivity.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value, score]) => ({ value, score }))
  }
  return raw
    .map((m) => parseActivityEntry(m.value, m.score))
    .filter((e): e is ActivityEntry => e !== null)
}

// Keep the memory social log a faithful zset model: identical members
// re-score, and the oldest falls off past the capacity bound. One insert
// can overflow by at most one, so eviction is a single min-score scan.
function pushSocialActivityMemory(m: MemoryStore, entry: ActivityEntry): void {
  const map = m.socialActivity
  map.set(activityMember(entry), activityScore(entry))
  while (map.size > MAX_ACTIVITY) {
    let min: [string, number] | undefined
    for (const e of map) {
      if (!min || e[1] < min[1]) min = e
    }
    if (!min) return
    map.delete(min[0])
  }
}

// Whether the store indexes these events — the social log's admission gate,
// and the trim's test for members whose event has left. Asked of Postgres
// because that is where events live: before VEN-980 both legs asked redis
// (or the memory map), which after the write-path cutover stopped holding
// event keys at all, so every RSVP and post was judged unindexed and the
// log pruned itself empty on each sweep.
//
// The horizon is a parameter, not re-derived here: the trim passes the one
// its DELETE runs on, so a caller that pins a clock gets one answer from
// both legs rather than two readings of Date.now().
async function indexedUris(
  uris: string[],
  cutoffMs: number,
): Promise<Set<string>> {
  if (!uris.length) return new Set()
  const db = await requireDb()
  return pgExistingEventUris(db, uris, cutoffMs)
}

// Drop every social member joined to any of these events. Social members
// carry an actor and so cannot be enumerated from a uri, but the log is
// capacity-bounded, so one read of it finds them all — which the trim's
// prune pass has already paid, hence `members` being passed in there.
async function dropSocialMembers(
  uris: string[],
  members?: string[],
): Promise<void> {
  if (!uris.length) return
  const gone = new Set(uris)
  const redis = await getRedisClient()
  if (!redis) {
    const m = memory()
    const known = members ?? [...m.socialActivity.keys()]
    for (const member of membersForUris(known, gone)) {
      m.socialActivity.delete(member)
    }
    return
  }
  const known = members ?? (await redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1))
  const stranded = membersForUris(known, gone)
  if (stranded.length) await redis.zRem(SOCIAL_ACTIVITY_KEY, stranded)
}

// Social members stranded by an RSVP or post write racing their event's
// removal in one replay sweep (the two paths are not mutually ordered) are
// invisible to readers — joinActivity drops them — but occupy capacity. One
// sweep per trim bounds their lifetime to the cron interval.
async function pruneUnjoinableSocial(cutoffMs: number): Promise<void> {
  const redis = await getRedisClient()
  const members = redis
    ? await redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1)
    : [...memory().socialActivity.keys()]
  if (!members.length) return
  const uris = new Set<string>()
  for (const raw of members) {
    const entry = parseActivityEntry(raw, 0)
    if (entry) uris.add(entry.uri)
  }
  const list = [...uris]
  if (!list.length) return
  const live = await indexedUris(list, cutoffMs)
  const gone = list.filter((u) => !live.has(u))
  if (!gone.length) return
  await dropSocialMembers(gone, members)
}

export type RsvpActivityUpsert = {
  actor: string
  rkey: string
  uri: string
  status: RsvpStatus
  createdAt: string
}

function memSocialRefKey(actor: string, rkey: string): string {
  return `${actor}\u0000${rkey}`
}

// RSVP and post-activity writes are read-modify-write (ref read + existence
// probe, then a pipeline), so unlike the append-only event path they must
// not interleave: the replay loop fires commit writes without awaiting each
// one, and a create→delete pair for the same record committing in reverse
// order would leave a ghost item for a record the user already removed.
// This process-wide chain applies them in arrival (= firehose) order; the
// chained volume is small — RSVPs are negligible next to events, and the
// posts socket filters to event-quoting creates plus raw delete commits
// (hundreds per window) before anything reaches the store — and
// cross-instance overlap is already excluded by the ingest lease.
let socialWriteChain: Promise<void> = Promise.resolve()
function chainSocialWrite(run: () => Promise<void>): Promise<void> {
  const next = socialWriteChain.then(run, run)
  socialWriteChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

// Twice the ingest horizon: strictly longer than any member the ref could
// ever need to clean up can live, with margin for the horizon being raised.
function socialRefTtlSec(nowMs: number): number {
  return Math.max(60, Math.ceil(((nowMs - ingestCutoffMs(nowMs)) * 2) / 1000))
}

// Record a network RSVP in the social activity log. Only RSVPs for events
// the store indexes are kept — one referencing anything else (an event
// outside the ingest horizon, a subject we never index) is dropped rather
// than parked as a permanently unjoinable member in the capacity-bounded
// log. An RSVP racing its own event's create inside one replay sweep can be
// dropped by that gate too; accepted — a later status change or replay
// re-fire re-asserts it, and the alternative is parking members for events
// that may never arrive. A status flip moves the actor's one member between
// kinds; notgoing (or an RSVP retargeted at another event) clears it.
export function upsertRsvpActivity(
  input: RsvpActivityUpsert,
  nowMs: number = Date.now(),
): Promise<void> {
  return chainSocialWrite(() => applyRsvpUpsert(input, nowMs))
}

async function applyRsvpUpsert(
  input: RsvpActivityUpsert,
  nowMs: number,
): Promise<void> {
  const { actor, rkey, uri, status, createdAt } = input
  const entry = deriveRsvpActivity(status, uri, actor, createdAt, nowMs)
  const redis = await getRedisClient()
  // One existence probe for both legs, against the store that holds events —
  // started before the ref read so the two round trips overlap. The replay
  // loop fires one of these per RSVP commit, so an extra serialized hop here
  // is per-commit latency on the ingest critical path.
  const indexed =
    entry === null
      ? Promise.resolve(false)
      : indexedUris([uri], servingCutoffMs()).then((live) => live.has(uri))
  if (!redis) {
    const live = await indexed
    const addable = entry !== null && live
    const m = memory()
    const refKey = memSocialRefKey(actor, rkey)
    const prevUri = m.rsvpRefs.get(refKey)
    if (prevUri && prevUri !== uri) {
      for (const member of rsvpMembersFor(actor, prevUri)) {
        m.socialActivity.delete(member)
      }
    }
    for (const member of rsvpMembersFor(actor, uri)) {
      m.socialActivity.delete(member)
    }
    if (!entry || !addable) {
      m.rsvpRefs.delete(refKey)
      return
    }
    pushSocialActivityMemory(m, entry)
    m.rsvpRefs.set(refKey, uri)
    return
  }
  const key = rsvpKey(actor, rkey)
  const [live, prevUri] = await Promise.all([indexed, redis.get(key)])
  // Re-derived from `entry` rather than taken straight off the probe, so the
  // branch below narrows it non-null (the probe only runs when it is).
  const addable = entry !== null && live
  // Pure miss — nothing stored for this record and nothing to store. The
  // steady-state majority of network RSVPs (out-of-horizon or unindexed
  // subjects) ends here without paying a write pipeline; safe because the
  // ref strictly outlives any member it could need to clean up.
  if (!prevUri && !addable) return
  const pipe = redis.multi()
  if (prevUri && prevUri !== uri) {
    pipe.zRem(SOCIAL_ACTIVITY_KEY, rsvpMembersFor(actor, prevUri))
  }
  // Clear both kinds before re-adding the current one, so going→interested
  // is a move, not a second member.
  pipe.zRem(SOCIAL_ACTIVITY_KEY, rsvpMembersFor(actor, uri))
  if (!addable) {
    pipe.del(key)
  } else {
    pipe.zAdd(SOCIAL_ACTIVITY_KEY, {
      score: activityScore(entry),
      value: activityMember(entry),
    })
    pipe.zRemRangeByRank(SOCIAL_ACTIVITY_KEY, 0, -(MAX_ACTIVITY + 1))
    pipe.set(key, uri, {
      expiration: { type: 'EX', value: socialRefTtlSec(nowMs) },
    })
  }
  await pipe.exec()
}

// An RSVP record was deleted: drop the actor's members for its subject. The
// commit carries no record body, so the subject comes from the ref written
// at upsert; no ref (expired, or the RSVP was never indexed) means nothing
// to drop.
export function deleteRsvpActivity(actor: string, rkey: string): Promise<void> {
  return chainSocialWrite(() => applyRsvpDelete(actor, rkey))
}

async function applyRsvpDelete(actor: string, rkey: string): Promise<void> {
  const redis = await getRedisClient()
  if (!redis) {
    const m = memory()
    const refKey = memSocialRefKey(actor, rkey)
    const uri = m.rsvpRefs.get(refKey)
    if (!uri) return
    for (const member of rsvpMembersFor(actor, uri)) {
      m.socialActivity.delete(member)
    }
    m.rsvpRefs.delete(refKey)
    return
  }
  const key = rsvpKey(actor, rkey)
  const uri = await redis.get(key)
  if (!uri) return
  const pipe = redis.multi()
  pipe.zRem(SOCIAL_ACTIVITY_KEY, rsvpMembersFor(actor, uri))
  pipe.del(key)
  await pipe.exec()
}

export type PostActivityUpsert = {
  actor: string
  rkey: string
  // The quoted event's uri — the member's join key, like every other entry.
  uri: string
  text: string
  createdAt: string
}

// Record a network post quoting an indexed event in the social activity
// log. Shares the RSVP path's whole contract: only posts about events the
// store indexes are kept (the socket already filtered for embed presence;
// this is the existence gate), a post racing its own event's create inside
// one replay sweep can be dropped (a replay re-fire re-asserts it), and
// writes ride the same serialized chain so a create→delete pair for one
// record can't commit in reverse order. The ref stores the exact member so
// the delete path (bodyless commit) can ZREM it; an edited post replaces
// its member rather than accumulating one per version.
export function upsertPostActivity(
  input: PostActivityUpsert,
  nowMs: number = Date.now(),
): Promise<void> {
  return chainSocialWrite(() => applyPostUpsert(input, nowMs))
}

async function applyPostUpsert(
  input: PostActivityUpsert,
  nowMs: number,
): Promise<void> {
  const { actor, rkey, uri, text, createdAt } = input
  const entry = derivePostActivity(uri, actor, rkey, text, createdAt, nowMs)
  const member = activityMember(entry)
  const redis = await getRedisClient()
  // Started before the redis reads so the round trips overlap — see the RSVP
  // path's note.
  const indexed = indexedUris([uri], servingCutoffMs()).then((live) =>
    live.has(uri),
  )
  if (!redis) {
    const addable = await indexed
    const m = memory()
    const refKey = memSocialRefKey(actor, rkey)
    const prev = m.postRefs.get(refKey)
    if (prev) m.socialActivity.delete(prev)
    for (const other of postedMembersFor(
      [...m.socialActivity.keys()],
      actor,
      uri,
    )) {
      m.socialActivity.delete(other)
    }
    if (!addable) {
      m.postRefs.delete(refKey)
      return
    }
    pushSocialActivityMemory(m, entry)
    m.postRefs.set(refKey, member)
    return
  }
  const key = postKey(actor, rkey)
  // The full (capacity-bounded) social log rides the read so the write can
  // enforce one live posted member per (actor, event) — the reader dedups
  // to one item anyway, and without this a post-spamming actor's members
  // would evict everyone else's. Quoting posts are rare enough that the
  // extra range read costs nothing at the volume this path sees.
  const [addable, prev, socialMembers] = await Promise.all([
    indexed,
    redis.get(key),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
  ])
  const sameSubject = postedMembersFor(socialMembers, actor, uri)
  // Pure miss — nothing stored for this record and nothing to store (the
  // quoted event is out of horizon or was never indexed). Ends without a
  // write pipeline, like the RSVP path's steady-state majority.
  if (!prev && !addable && !sameSubject.length) return
  const pipe = redis.multi()
  // Unconditional, like the RSVP path: a re-fired commit whose event has
  // since left the store (prev === member, not addable) must take the
  // stranded member with the ref, or the member outlives its only removal
  // route. When addable re-adds the same member below, the remove is a
  // harmless re-score. The same-subject set covers the actor's other posts
  // about this event (and usually contains prev); prev is still removed
  // separately because a retargeted record's old member is about a
  // *different* event uri.
  const drops = new Set(sameSubject)
  if (prev) drops.add(prev)
  if (drops.size) pipe.zRem(SOCIAL_ACTIVITY_KEY, [...drops])
  if (!addable) {
    pipe.del(key)
  } else {
    pipe.zAdd(SOCIAL_ACTIVITY_KEY, {
      score: activityScore(entry),
      value: member,
    })
    pipe.zRemRangeByRank(SOCIAL_ACTIVITY_KEY, 0, -(MAX_ACTIVITY + 1))
    pipe.set(key, member, {
      expiration: { type: 'EX', value: socialRefTtlSec(nowMs) },
    })
  }
  await pipe.exec()
}

// A post record was deleted: drop the exact member its upsert stored. The
// single-record case of the batch below, so there is exactly one
// implementation of the ref→member removal contract.
export function deletePostActivity(actor: string, rkey: string): Promise<void> {
  return deletePostActivities([{ actor, rkey }])
}

export type PostRef = { actor: string; rkey: string }

// One MGET per chunk instead of a point GET per delete.
const POST_DELETE_CHUNK = 500

// Batch form of deletePostActivity, for the posts replay: the socket sees
// every post delete on the network, and a deep (cold-start) window carries
// tens of thousands of them — probing each with a serialized point GET
// would hold the cron far past its budget, so the replay collects them and
// flushes here after its upserts drain. The misses (almost all of them)
// cost one MGET slot each and nothing more. Deferring deletes to the end
// of the window is order-safe: a record's delete commit always follows its
// create/update commits in firehose time, so applying it last converges to
// the same state.
export function deletePostActivities(refs: PostRef[]): Promise<void> {
  if (!refs.length) return Promise.resolve()
  return chainSocialWrite(() => applyPostDeletes(refs))
}

async function applyPostDeletes(refs: PostRef[]): Promise<void> {
  const redis = await getRedisClient()
  if (!redis) {
    const m = memory()
    for (const { actor, rkey } of refs) {
      const refKey = memSocialRefKey(actor, rkey)
      const member = m.postRefs.get(refKey)
      if (!member) continue
      m.socialActivity.delete(member)
      m.postRefs.delete(refKey)
    }
    return
  }
  for (let start = 0; start < refs.length; start += POST_DELETE_CHUNK) {
    const chunk = refs.slice(start, start + POST_DELETE_CHUNK)
    const keys = chunk.map((r) => postKey(r.actor, r.rkey))
    const members = await redis.mGet(keys)
    const drops: string[] = []
    const keyDrops: string[] = []
    for (let i = 0; i < chunk.length; i++) {
      const member = members[i]
      if (!member) continue
      drops.push(member)
      keyDrops.push(keys[i])
    }
    if (!drops.length) continue
    const pipe = redis.multi()
    pipe.zRem(SOCIAL_ACTIVITY_KEY, drops)
    pipe.del(keyDrops)
    await pipe.exec()
  }
}

// Upsert the com.venuecms.event.extras sidecar for the event at `target`.
// The sidecar may arrive before its event during replay, so it lives in its
// own row and is only combined with the event at read time.
export async function upsertExtras(
  target: ExtrasTarget,
  extras: EventExtras,
): Promise<void> {
  // An empty sidecar means the publisher cleared it, so the row goes rather
  // than lingering — judged on the whole unit (hasExtras), since an event can
  // name its venue while crediting nobody.
  if (!hasExtras(extras)) {
    await deleteExtras(target)
    return
  }
  const db = await requireDb()
  await pgUpsertExtras(db, target, extras)
}

export async function deleteExtras(target: ExtrasTarget): Promise<void> {
  const db = await requireDb()
  await pgDeleteExtras(db, target)
}

// Persist a recovered cid (the RSVP write path fetches it from the owning
// PDS — see resolveSubject). Like the extras sidecar, it lives in its own
// column rather than being written back into the event payload: jetstream's
// upsertEvent may commit a newer version of the record between a read and a
// write here, and a read-modify-write of the payload would revert that
// update. An inline cid always wins at read time, so this only ever fills
// gaps.
export async function setEventCid(uri: string, cid: string): Promise<void> {
  const db = await requireDb()
  await pgSetEventCid(db, uri, cid)
}

export async function deleteEvent(uri: string): Promise<void> {
  const db = await requireDb()
  await pgDeleteEvent(db, uri)
  // After the row is gone, so a reader racing the two never sees activity
  // for an event the store still serves — it sees the event without its
  // activity, which joinActivity renders as nothing rather than as a dead
  // link. Best-effort: the event is deleted either way, and the trim's
  // prune-unjoinable pass is the backstop for a member left behind.
  await dropSocialMembers([uri]).catch((err: unknown) => {
    console.error('[store] social cleanup after delete failed', err)
  })
}

// Bound the store by age: events whose time has fallen behind the ingest
// horizon are evicted, which is what turns "max ~1 month" from an
// ingest-only filter into a store invariant (indexed events age out, and a
// stale copy left behind by a gated-out update eventually leaves too). The
// count cap the redis keyspace needed is gone with it — Postgres has no
// memory ceiling to defend, and the 30-day horizon was always the real
// bound (VEN-971).
//
// The social log shares that horizon: entries about events old enough to
// age out of the store are no longer news.
//
// Two independent legs, settled rather than sequenced, which is what the
// two-store trim used allSettled for and for the same reason: a pg failure
// here is a query_timeout on a big delete backlog, and sequencing the social
// passes behind it would stop the log draining on exactly the sweeps where
// it matters. The pg error wins — event retention is the leg the sweep
// reports and retries on — and a redis blip is logged, never propagated.
//
// Running concurrently means a member whose event this very DELETE removes
// can survive the sweep; the next one prunes it, which is the same bound the
// race between an activity write and its event's removal already has.
export async function trimStore(nowMs: number = Date.now()): Promise<void> {
  const cutoffMs = ingestCutoffMs(nowMs)
  const [social, events] = await Promise.allSettled([
    trimSocialActivity(cutoffMs),
    requireDb().then((db) => pgTrimEvents(db, cutoffMs)),
  ])
  if (social.status === 'rejected') {
    console.error('[store] social trim failed', social.reason)
  }
  if (events.status === 'rejected') throw events.reason
}

async function trimSocialActivity(cutoffMs: number): Promise<void> {
  await ageOutSocialActivity(cutoffMs)
  await pruneUnjoinableSocial(cutoffMs)
}

async function ageOutSocialActivity(cutoffMs: number): Promise<void> {
  const redis = await getRedisClient()
  if (!redis) {
    const m = memory()
    for (const [member, score] of m.socialActivity) {
      if (score < cutoffMs) m.socialActivity.delete(member)
    }
    return
  }
  await redis.zRemRangeByScore(SOCIAL_ACTIVITY_KEY, '-inf', `(${cutoffMs}`)
}

// --- event reads -----------------------------------------------------------

export async function loadAllEvents(): Promise<VenueEvent[]> {
  const db = await requireDb()
  return pgLoadAllEvents(db, servingCutoffMs())
}

// Cheap cardinality probe, so freshness checks don't have to haul the whole
// store out just to learn whether it is empty.
export async function countEvents(): Promise<number> {
  const db = await requireDb()
  return pgCountEvents(db, servingCutoffMs())
}

// The modes present in the store, for the feed's mode picker.
export async function loadModes(): Promise<string[]> {
  const db = await requireDb()
  return pgLoadModes(db, servingCutoffMs())
}

export type FeedPage = {
  events: CardEvent[]
  nextCursor: string | null
  matched: number
  // Whether `matched` is the match count or a floor under it. Always true
  // now that one WHERE clause answers every filter — kept in the shape
  // because the client renders a floor as "N+" and the field is part of the
  // wire contract.
  matchedExact: boolean
  total: number
  modes: string[]
}

// One page of the feed. `nowMs` must be the clock the cursor pinned (see
// FeedCursor) — fetchEvents reads it off the cursor for exactly that reason.
export async function loadFeedPage(
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<FeedPage> {
  const db = await requireDb()
  return pgLoadFeedPage(db, filters, opts, nowMs, servingCutoffMs())
}

// The map's read: the plottable events in feed order, plus the counts over the
// whole match set. `dids` limits it to those repos.
export async function loadMapEvents(
  filters: EventFilters,
  nowMs: number,
  dids?: string[],
): Promise<MapEventsRead> {
  const db = await requireDb()
  return pgLoadMapEvents(db, filters, nowMs, servingCutoffMs(), dids)
}

export async function hasPlottableEvents(dids: string[]): Promise<boolean> {
  const db = await requireDb()
  return pgHasPlottableEvents(db, dids, servingCutoffMs())
}

// Point lookup: the first URI with a stored event wins. Callers pass one
// candidate URI per ingested collection since the collection isn't recoverable
// from (did, rkey) alone.
export async function loadEventByUris(
  uris: string[],
): Promise<VenueEvent | null> {
  if (!uris.length) return null
  const db = await requireDb()
  return pgLoadEventByUris(db, uris, servingCutoffMs())
}

// Batch point lookup: exactly the requested URIs, artists joined, misses
// dropped — never the whole store. For the calendar, which prints the prose.
export async function loadEventsByUris(uris: string[]): Promise<VenueEvent[]> {
  const db = await requireDb()
  return pgLoadEventsByUris(db, uris, servingCutoffMs())
}

// The same lookup for pages that list events as cards.
export async function loadCardEventsByUris(
  uris: string[],
): Promise<CardEvent[]> {
  const db = await requireDb()
  return pgLoadCardEventsByUris(db, uris, servingCutoffMs())
}

// The venue-name derivation's read, over up to VENUE_NAME_SCAN_CAP events per
// repo (VEN-862) — locations only, for the label batches.
export async function loadEventLocationsByUris(
  uris: string[],
): Promise<EventLocations[]> {
  const db = await requireDb()
  return pgLoadEventLocationsByUris(db, uris, servingCutoffMs())
}

// The venue page's identity read (name, site, address — VEN-1075), which
// also plucks the payload's outbound links; single-DID callers only (see
// pgLoadEventIdentityByUris on why the label batches stay off it).
export async function loadEventIdentityByUris(
  uris: string[],
): Promise<EventIdentityFields[]> {
  const db = await requireDb()
  return pgLoadEventIdentityByUris(db, uris, servingCutoffMs())
}

// Which URIs each of these repos published.
//
// Every requested DID gets an entry, empty when it published nothing — the
// difference between "no events" and "not asked about" is load-bearing for
// every caller.
//
// `perDidLimit` stops collecting past that many URIs for a DID, for callers
// whose question is already answered by then: the venue-name derivation gives
// up above VENUE_NAME_SCAN_CAP, so there is no reason to materialise an
// aggregator's 50k URIs into an array it will throw away (VEN-862).
export async function loadEventUrisByDids(
  dids: string[],
  opts: { perDidLimit?: number } = {},
): Promise<Map<string, string[]>> {
  const db = await requireDb()
  return pgLoadEventUrisByDids(db, dids, servingCutoffMs(), opts)
}

// Several repos at once, for the For You feed's followed venues: each repo's
// first events in feed order, up to the cap.
export async function loadCardEventsByDids(
  dids: string[],
  perDidLimit: number,
  nowMs: number,
): Promise<CardEvent[]> {
  const db = await requireDb()
  return pgLoadCardEventsByDids(db, dids, perDidLimit, nowMs, servingCutoffMs())
}

// The For You feed under a filter. See pgLoadCardEventsInScope.
export async function loadCardEventsInScope(
  filters: EventFilters,
  scope: { dids: string[]; uris: string[] },
  limit: number,
  nowMs: number,
): Promise<CardEvent[]> {
  const db = await requireDb()
  return pgLoadCardEventsInScope(
    db,
    filters,
    scope,
    limit,
    nowMs,
    servingCutoffMs(),
  )
}

// The artists across the whole For You feed. See pgLoadArtistsInScope.
export async function loadArtistsInScope(
  scope: { dids: string[]; uris: string[] },
  limit: number,
): Promise<string[]> {
  const db = await requireDb()
  return pgLoadArtistsInScope(db, scope, limit, servingCutoffMs())
}

// The tags across the whole For You feed. See pgLoadTagsInScope.
export async function loadTagsInScope(
  scope: { dids: string[]; uris: string[] },
  limit: number,
): Promise<string[]> {
  const db = await requireDb()
  return pgLoadTagsInScope(db, scope, limit, servingCutoffMs())
}

// Which of these repos have at least one indexed event — the follow gate's
// question, answered without reading an event body.
export async function didsWithEvents(dids: string[]): Promise<Set<string>> {
  const db = await requireDb()
  return pgDidsWithEvents(db, dids, servingCutoffMs())
}

// Which of these repos hold a venue sidecar — what makes an account
// offerable, for the onboarding packs that now apply the same gate as the
// signed-in Follow Suggestions (VEN-1046).
export async function didsWithExtras(dids: string[]): Promise<Set<string>> {
  const db = await requireDb()
  return pgDidsWithExtras(db, dids)
}

// One page of a single repo's events, in the same feed order and under the
// same keyset cursor as the feed (VEN-862): rendering a repo's whole history
// put a megabyte of HTML on the wire for an aggregator repo and read every
// one of its payloads to get there.
export type VenueEventsPage = {
  events: CardEvent[]
  nextCursor: string | null
  // How many events this repo has indexed, across all pages.
  matched: number
}

export async function loadVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage> {
  const db = await requireDb()
  return pgLoadVenueEventsPage(db, did, opts, nowMs, servingCutoffMs())
}

// Bounded candidate set for facet type-ahead lookups. With a query the
// tsquery narrows; without one a bounded browse slice (upcoming soonest
// first, topped up with recent past) serves as the sample — so one keystroke
// never reads more than `cap` events, independent of whatever filters
// currently narrow the feed.
export async function facetCandidateEvents(
  q: string,
  cap: number,
): Promise<LeanEvent[]> {
  const db = await requireDb()
  return pgFacetCandidateEvents(db, q, cap, Date.now(), servingCutoffMs())
}

// --- pipeline state --------------------------------------------------------

export async function setMeta(field: string, value: string): Promise<void> {
  const db = await requireDb()
  await pgSetMeta(db, field, value)
}

export async function getMeta(field: string): Promise<string | null> {
  const db = await requireDb()
  return pgGetMeta(db, field)
}

// Non-blocking cross-instance lease for the ingest pipeline (VEN-835). The
// freshness stamp cannot double as this: it leases only REFRESH_MS, while a
// pipeline (replay + full sweep + trim) runs for minutes, so a later trigger
// would start a second replay alongside a live walk — the overlap the ordering
// in ingestThenTrim exists to prevent, and one the rev-skip now pins. SET NX
// PX, so a holder killed mid-pipeline (serverless timeout) releases on expiry
// rather than wedging ingestion; there is no unlock, the TTL is the contract.
// A caller that loses the race skips its run rather than waiting — another
// instance is already doing the work.
//
// The one key not scoped by environment: it guards the writes to Postgres, and
// environments that share a redis URL may share a database too.
const INGEST_LEASE_KEY = `${BASE_KEY_PREFIX}:ingest-lease`

// 'acquired' — this caller owns the pipeline. 'held' — somebody else does, so
// stand down. 'error' — the store could not answer, which is NOT the same as
// held: treating a failed write (maxmemory, read-only replica, MISCONF) as a
// live lease would make the cron stand down silently and forever, hiding the
// outage behind a clean skip. Callers proceed on 'error' and let the pipeline
// surface the real failure.
export type LeaseOutcome = 'acquired' | 'held' | 'error'

export async function acquireIngestLease(ttlMs: number): Promise<LeaseOutcome> {
  const redis = await getRedisClient()
  if (!redis) {
    // Single-process dev/test: the in-process single flights already cover it.
    return 'acquired'
  }
  try {
    const res = await redis.set(INGEST_LEASE_KEY, '1', {
      condition: 'NX',
      expiration: { type: 'PX', value: Math.max(1, Math.floor(ttlMs)) },
    })
    return res === null ? 'held' : 'acquired'
  } catch {
    return 'error'
  }
}

// Released on completion, so a pipeline that finishes in 70s doesn't keep the
// next cron tick standing down for the rest of the TTL. The TTL is only the
// crash net for a holder that never gets here.
export async function releaseIngestLease(): Promise<void> {
  const redis = await getRedisClient()
  if (!redis) return
  await redis.del(INGEST_LEASE_KEY).catch(() => undefined)
}

// Read-only probe for callers that must not *take* the lease: a page render
// has no business holding it (its function dies long before a pipeline ends),
// but it does need to know whether a pipeline is running before it writes.
export async function isIngestLeaseHeld(): Promise<boolean> {
  const redis = await getRedisClient()
  if (!redis) return false
  return (await redis.get(INGEST_LEASE_KEY).catch(() => null)) !== null
}

// Persisted set of repo DIDs to backfill directly via listRecords. Populated
// from env seeds and from DIDs discovered live on the firehose, so a repo we
// have seen once keeps getting fully re-synced regardless of firehose timing.
export async function addKnownRepo(did: string): Promise<void> {
  return addKnownRepos([did])
}

// Batched variant: discovery registers hundreds of DIDs per sweep, which must
// be one statement, not one round trip per DID.
export async function addKnownRepos(dids: string[]): Promise<void> {
  const cleaned = [...new Set(dids.map((d) => d.trim()).filter(Boolean))]
  if (cleaned.length === 0) return
  const db = await requireDb()
  await pgAddKnownRepos(db, cleaned)
}

export async function getKnownRepos(): Promise<string[]> {
  const db = await requireDb()
  return pgKnownRepos(db)
}

// Per-repo timestamp (ms) of the last completed listRecords backfill. Lets the
// periodic sweep pick only new/stale repos instead of re-pulling every known
// repo on each cron run.
export async function markRepoSynced(
  repo: string,
  atMs: number,
): Promise<void> {
  const key = repo.trim()
  if (!key) return
  const db = await requireDb()
  await pgMarkRepoSynced(db, key, atMs)
}

// Which repos a sweep could pick, without reading the whole set (see
// pgRepoSweepCandidates).
export async function getRepoSweepCandidates(
  seeds: string[],
  dueBeforeMs: number,
  limit: number,
): Promise<{ did: string; syncedAtMs?: number }[]> {
  const db = await requireDb()
  return pgRepoSweepCandidates(db, seeds, dueBeforeMs, limit)
}

export async function getRepoSyncTimes(): Promise<Record<string, number>> {
  const db = await requireDb()
  return pgRepoSyncTimes(db)
}

// Cached resolution/sync state for a known repo (VEN-835): the PDS endpoint
// its DID resolved to (saves a PLC round trip per repo per sweep, re-checked
// after pdsAt ages past the TTL so a migrated repo can't pin to a retired
// host that still answers), and the repo rev of the last complete listRecords
// walk (lets the sweep skip the walk entirely when
// com.atproto.sync.getLatestCommit reports no change). It lives in the same
// store as the events, so a store that loses events loses its revs with
// them — a skip can never hide events a lost store dropped. The `gen` field
// pins that to the schema lineage: STORE_GENERATION in db/migrations.ts,
// which lives with the schema because it must be importable from plain node
// (this module's server-only marker forbids that).
export type RepoState = {
  pds?: string
  // When the PDS endpoint was last resolved from the DID document (ms).
  pdsAt?: number
  rev?: string
  // The STORE_GENERATION whose complete walk stamped `rev` — see above.
  gen?: number
  // The presence heal on the walk that stamped `rev` failed. The rev is still
  // stamped (a repo with a permanently unreadable presence record must not
  // re-walk its event history forever), so this is what tells the next
  // unchanged-skip to retry that one getRecord.
  presenceFailed?: true
}

export async function getRepoState(did: string): Promise<RepoState> {
  const key = did.trim()
  if (!key) return {}
  const db = await requireDb()
  return pgGetRepoState(db, key)
}

// Bulk read for the sweep: one statement for the whole batch instead of one
// per repo on each worker's critical path. Scoped to the requested DIDs,
// because the set grows with network-wide discovery and a sweep only ever
// needs its own batch. Unknown DIDs are simply absent from the result.
export async function getRepoStates(
  dids: string[],
): Promise<Record<string, RepoState>> {
  const db = await requireDb()
  return pgGetRepoStates(db, dids)
}

export async function setRepoState(
  did: string,
  state: RepoState,
): Promise<void> {
  const key = did.trim()
  if (!key) return
  const db = await requireDb()
  await pgSetRepoState(db, key, state)
}

// Public read mirror of a venue's self-declared presence record (VEN-833).
// The canonical copy lives in the venue's own repo (written at claim time);
// this is what public venue pages read, since nothing else in the app
// resolves arbitrary PDSes at request time. Value is the serialized record.
export async function setVenuePresence(
  did: string,
  json: string,
): Promise<void> {
  const key = did.trim()
  if (!key) return
  const db = await requireDb()
  // Propagating on purpose: the backfill's presence heal reports 'failed'
  // (and sets presenceFailed, so the rev-skip retries) only when this
  // throws — a swallowed failure would be stamped as synced and never
  // revisited. The one caller that must not fail on a store outage (the
  // venue claim) bounds and catches it at the call site instead.
  await pgSetVenuePresence(db, key, json)
}

export async function getVenuePresence(did: string): Promise<string | null> {
  const key = did.trim()
  if (!key) return null
  const db = await requireDb()
  return pgGetVenuePresence(db, key)
}

// The same question for a set of repos, in one query — the verified tick is
// asked about every distinct publisher on a page of the feed, and that set
// is as big as the viewer's follow list (VEN-1032). Only claimed repos are
// in the map.
export async function getVenuePresences(
  dids: string[],
): Promise<Map<string, string>> {
  if (!dids.length) return new Map()
  const db = await requireDb()
  return pgGetVenuePresences(db, dids)
}

// Every claimed venue, nearest first when there is a point to measure from.
export async function loadFollowCandidateRows(
  near: { lat: number; lng: number } | null,
  limit: number,
): Promise<FollowCandidateRow[]> {
  const db = await requireDb()
  return pgLoadFollowCandidates(db, near, limit, servingCutoffMs())
}

// Deleting the presence record from the venue's repo (any atproto client can)
// must un-claim the page here too — the firehose delete path calls this so a
// mirror entry is never immortal.
export async function deleteVenuePresence(did: string): Promise<void> {
  const key = did.trim()
  if (!key) return
  const db = await requireDb()
  await pgDeleteVenuePresence(db, key)
}

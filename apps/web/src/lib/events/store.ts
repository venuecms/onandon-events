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
  pgEventPublisherDids,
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
  pgLoadEarlierCardEventsInScope,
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

// What is left in redis is the hot, cache-shaped state: the people-activity
// log, the rsvp/post refs a bodyless delete needs to find its members, and the
// ingest lease. A database is required — the fallback for events went with the
// redis leg.

const MAX_ACTIVITY = envNumber(process.env.REDIS_MAX_ACTIVITY, 500)

const REDIS_URL = process.env.REDIS_URL

// Server-only module, so a plain env read is safe here.
const BASE_KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'venue:v1'
export const KEY_PREFIX = environmentKey(BASE_KEY_PREFIX)

const SOCIAL_ACTIVITY_KEY = `${KEY_PREFIX}:activity:social`

// Maps an actor's RSVP record to its subject event uri, so a bodyless delete or
// retarget can find the log members to drop.
function rsvpKey(actor: string, rkey: string) {
  return `${KEY_PREFIX}:rsvp:${actor}:${rkey}`
}

// Holds the member itself, unlike the RSVP ref: posted members carry the text
// snippet, which a bodyless delete could not reconstruct to ZREM.
function postKey(actor: string, rkey: string) {
  return `${KEY_PREFIX}:post:${actor}:${rkey}`
}

// The memory twin exists so a dev box without redis still runs; it models the
// zset rather than re-implementing the semantics.
type MemoryStore = {
  // Serialized entry → score, so re-adding an identical member re-scores it
  // instead of duplicating.
  socialActivity: Map<string, number>
  rsvpRefs: Map<string, string>
  postRefs: Map<string, string>
}

// Exported so tests inject and clean up the exact seams this module reads.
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

// A null from getDb() means DATABASE_URL is unset — a configuration error, not
// an empty store, which to the ingest pipeline looks like a network with no
// events.
async function requireDb(): Promise<DbClient> {
  const db = await getDb()
  if (!db) {
    throw new Error('DATABASE_URL must be set: Postgres is the event store')
  }
  return db
}

// Taken at call time exactly as the trim takes it: the deletes only run at the
// sweep's cadence, so between sweeps the reads keep aged rows out of answers.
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

// Record and sidecar live in disjoint rows and may arrive in any order.
// Different tables means no read-modify-write race, and readers join on (did,
// rkey).
export async function upsertEvent(event: VenueEvent): Promise<void> {
  return upsertEvents([event])
}

export async function upsertEvents(events: VenueEvent[]): Promise<void> {
  if (!events.length) return
  // Dedupe within the batch (last write wins) so one URI reaches the upsert once.
  const byUri = new Map<string, VenueEvent>()
  for (const event of events) {
    byUri.set(event.uri, { ...event, tags: normalizeTags(event.tags) })
  }
  const db = await requireDb()
  // Failures propagate: the backfill stamps a repo's rev only after a walk
  // whose upserts all succeeded, so a swallowed one becomes a permanent gap.
  await pgUpsertEvents(db, [...byUri.values()])
}

// The whole zset rather than a fixed page: the follow graph filters these after
// the read, and a page sized before scoping would let one network-wide RSVP
// burst starve a follower's feed.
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

// One insert can overflow by at most one, so eviction is a single min-score scan.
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

// Asked of Postgres because that is where events live. The horizon is a
// parameter rather than re-derived here, so a caller that pins a clock gets one
// answer from both legs.
async function indexedUris(
  uris: string[],
  cutoffMs: number,
): Promise<Set<string>> {
  if (!uris.length) return new Set()
  const db = await requireDb()
  return pgExistingEventUris(db, uris, cutoffMs)
}

// Social members carry an actor and so cannot be enumerated from a uri, but the
// log is capacity-bounded, so one read of it finds them all.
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

// Members stranded by a write racing their event's removal are invisible to
// readers but occupy capacity; one pass per trim bounds their lifetime.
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

// Read-modify-write, so unlike the append-only event path these must not
// interleave: a create→delete pair for one record committing in reverse order
// would leave a ghost item. The ingest lease excludes cross-instance overlap.
let socialWriteChain: Promise<void> = Promise.resolve()
function chainSocialWrite(run: () => Promise<void>): Promise<void> {
  const next = socialWriteChain.then(run, run)
  socialWriteChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

// Twice the ingest horizon: strictly longer than any member the ref could ever
// need to clean up can live.
function socialRefTtlSec(nowMs: number): number {
  return Math.max(60, Math.ceil(((nowMs - ingestCutoffMs(nowMs)) * 2) / 1000))
}

// Only RSVPs for events the store indexes are kept — anything else would park a
// permanently unjoinable member in a capacity-bounded log. A status flip moves
// the actor's one member between kinds; notgoing clears it.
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
  // One existence probe for both legs, started before the ref read so the two
  // round trips overlap: the replay loop fires one of these per RSVP commit.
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
  // Re-derived from `entry` rather than taken off the probe, so the branch
  // below narrows it non-null.
  const addable = entry !== null && live
  // Pure miss — the steady-state majority of network RSVPs. Safe because the
  // ref strictly outlives any member it could need to clean up.
  if (!prevUri && !addable) return
  const pipe = redis.multi()
  if (prevUri && prevUri !== uri) {
    pipe.zRem(SOCIAL_ACTIVITY_KEY, rsvpMembersFor(actor, prevUri))
  }
  // Clear both kinds before re-adding the current one, so going→interested is a
  // move rather than a second member.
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

// The commit carries no record body, so the subject comes from the ref written
// at upsert; no ref means nothing to drop.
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

// The ref stores the exact member so the bodyless delete path can ZREM it, and
// an edited post replaces its member rather than accumulating one per version.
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
  // Started before the redis reads so the round trips overlap — see the RSVP path.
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
  // The full (capacity-bounded) log rides the read so the write can enforce one
  // live posted member per (actor, event): without it a post-spamming actor's
  // members would evict everyone else's.
  const [addable, prev, socialMembers] = await Promise.all([
    indexed,
    redis.get(key),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
  ])
  const sameSubject = postedMembersFor(socialMembers, actor, uri)
  // Pure miss — the quoted event is out of horizon or was never indexed.
  if (!prev && !addable && !sameSubject.length) return
  const pipe = redis.multi()
  // Unconditional, like the RSVP path: a re-fired commit whose event has left
  // the store must take the stranded member with the ref. prev is removed
  // separately, since a retargeted record's old member is about a different
  // event uri.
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

// The single-record case of the batch below, so the ref→member removal contract
// has exactly one implementation.
export function deletePostActivity(actor: string, rkey: string): Promise<void> {
  return deletePostActivities([{ actor, rkey }])
}

export type PostRef = { actor: string; rkey: string }

// One MGET per chunk instead of a point GET per delete.
const POST_DELETE_CHUNK = 500

// Deferring deletes to the end of the window is order-safe: a record's delete
// commit always follows its create/update commits in firehose time.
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

// The sidecar may arrive before its event during replay, so it lives in its own
// row and is only combined with the event at read time.
export async function upsertExtras(
  target: ExtrasTarget,
  extras: EventExtras,
): Promise<void> {
  // Judged on the whole unit, since an event can name its venue while crediting
  // nobody.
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

// Its own column rather than written back into the payload: jetstream may
// commit a newer version of the record between a read and a write here, which a
// read-modify-write of the payload would revert.
export async function setEventCid(uri: string, cid: string): Promise<void> {
  const db = await requireDb()
  await pgSetEventCid(db, uri, cid)
}

export async function deleteEvent(uri: string): Promise<void> {
  const db = await requireDb()
  await pgDeleteEvent(db, uri)
  // After the row is gone, so a reader racing the two sees the event without
  // its activity rather than activity for an event that is gone. Best-effort:
  // the trim's prune-unjoinable pass is the backstop.
  await dropSocialMembers([uri]).catch((err: unknown) => {
    console.error('[store] social cleanup after delete failed', err)
  })
}

// Events whose time has fallen behind the ingest horizon are evicted, which
// turns "max ~1 month" from an ingest-only filter into a store invariant. Two
// independent legs, settled rather than sequenced: sequencing the social passes
// behind a big delete backlog would stop the log draining on exactly the sweeps
// where it matters. The pg error wins; a redis blip is only logged. Running
// concurrently means a member whose event this very DELETE removes can survive
// the sweep; the next one prunes it.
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

export async function loadAllEvents(): Promise<VenueEvent[]> {
  const db = await requireDb()
  return pgLoadAllEvents(db, servingCutoffMs())
}

// Cheap cardinality probe, so freshness checks don't haul the whole store out
// just to learn whether it is empty.
export async function countEvents(): Promise<number> {
  const db = await requireDb()
  return pgCountEvents(db, servingCutoffMs())
}

export async function loadModes(): Promise<string[]> {
  const db = await requireDb()
  return pgLoadModes(db, servingCutoffMs())
}

export type FeedPage = {
  events: CardEvent[]
  nextCursor: string | null
  matched: number
  // Always true now that one WHERE clause answers every filter, but the field
  // is part of the wire contract and the client renders a floor as "N+".
  matchedExact: boolean
  total: number
  modes: string[]
}

// `nowMs` must be the clock the cursor pinned (see FeedCursor).
export async function loadFeedPage(
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<FeedPage> {
  const db = await requireDb()
  return pgLoadFeedPage(db, filters, opts, nowMs, servingCutoffMs())
}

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

// Callers pass one candidate URI per ingested collection, since the collection
// isn't recoverable from (did, rkey) alone.
export async function loadEventByUris(
  uris: string[],
): Promise<VenueEvent | null> {
  if (!uris.length) return null
  const db = await requireDb()
  return pgLoadEventByUris(db, uris, servingCutoffMs())
}

export async function loadEventsByUris(uris: string[]): Promise<VenueEvent[]> {
  const db = await requireDb()
  return pgLoadEventsByUris(db, uris, servingCutoffMs())
}

export async function loadCardEventsByUris(
  uris: string[],
  opts: { sinceMs?: number } = {},
): Promise<CardEvent[]> {
  const db = await requireDb()
  return pgLoadCardEventsByUris(db, uris, servingCutoffMs(), opts)
}

export async function loadEventLocationsByUris(
  uris: string[],
): Promise<EventLocations[]> {
  const db = await requireDb()
  return pgLoadEventLocationsByUris(db, uris, servingCutoffMs())
}

// Single-DID callers only (see pgLoadEventIdentityByUris).
export async function loadEventIdentityByUris(
  uris: string[],
): Promise<EventIdentityFields[]> {
  const db = await requireDb()
  return pgLoadEventIdentityByUris(db, uris, servingCutoffMs())
}

// Every requested DID gets an entry, empty when it published nothing: "no
// events" and "not asked about" are different answers for every caller.
// `perDidLimit` stops collecting past that many URIs, so an aggregator's 50k
// are never materialised into an array the caller throws away.
export async function loadEventUrisByDids(
  dids: string[],
  opts: { perDidLimit?: number } = {},
): Promise<Map<string, string[]>> {
  const db = await requireDb()
  return pgLoadEventUrisByDids(db, dids, servingCutoffMs(), opts)
}

export async function loadCardEventsByDids(
  dids: string[],
  perDidLimit: number,
  nowMs: number,
  opts: { sinceMs?: number } = {},
): Promise<CardEvent[]> {
  const db = await requireDb()
  return pgLoadCardEventsByDids(
    db,
    dids,
    perDidLimit,
    nowMs,
    servingCutoffMs(),
    opts,
  )
}

// `nowMs` must be the clock the cursor pinned (see FeedCursor).
export async function loadEarlierCardEventsInScope(
  scope: { dids: string[]; uris: string[] },
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<{ events: CardEvent[]; nextCursor: string | null }> {
  const db = await requireDb()
  return pgLoadEarlierCardEventsInScope(
    db,
    scope,
    opts,
    nowMs,
    servingCutoffMs(),
  )
}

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

export async function loadTagsInScope(
  scope: { dids: string[]; uris: string[] },
  limit: number,
): Promise<string[]> {
  const db = await requireDb()
  return pgLoadTagsInScope(db, scope, limit, servingCutoffMs())
}

// The follow gate's question, answered without reading an event body.
export async function didsWithEvents(dids: string[]): Promise<Set<string>> {
  const db = await requireDb()
  return pgDidsWithEvents(db, dids, servingCutoffMs())
}

// 32 getRelationships chunks of 30, comfortably above the ~635 event-publishing
// repos the relay knows network-wide. A backstop rather than a tuning knob:
// past what the relationships budget serves the check throws rather than slows,
// so raising this would switch the leg off instead of widening it.
const MAX_EVENT_PUBLISHERS = 30 * 32

// The batch RELATIONSHIPS_BUDGET_MS was sized against: 22 chunks, six waves.
// The warning is anchored here because this is where the leg starts to be at
// risk.
const PUBLISHERS_WARN_AT = 30 * 22

export async function eventPublisherDids(): Promise<string[]> {
  const db = await requireDb()
  const dids = await pgEventPublisherDids(
    db,
    servingCutoffMs(),
    MAX_EVENT_PUBLISHERS,
    Date.now(),
  )
  // Nothing on the page looks wrong in either case, so this is the only place
  // it is said. The fix is a tighter horizon or a per-viewer narrowing, not a
  // bigger cap.
  if (dids.length >= PUBLISHERS_WARN_AT) {
    const truncated = dids.length === MAX_EVENT_PUBLISHERS
    console.warn(
      `[publishers] ${dids.length} event publishers, past the ${PUBLISHERS_WARN_AT} the friend-follow check is sized for${truncated ? `; the list also hit the ${MAX_EVENT_PUBLISHERS} cap and is now incomplete` : ''}`,
    )
  }
  return dids
}

// What makes an account offerable: the onboarding packs apply the same gate as
// the signed-in Follow Suggestions.
export async function didsWithExtras(dids: string[]): Promise<Set<string>> {
  const db = await requireDb()
  return pgDidsWithExtras(db, dids)
}

// Paged under the same keyset cursor as the feed: rendering a repo's whole
// history put a megabyte of HTML on the wire for an aggregator repo.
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

// With a query the tsquery narrows; without one a bounded browse slice is the
// sample — so one keystroke never reads more than `cap` events.
export async function facetCandidateEvents(
  q: string,
  cap: number,
): Promise<LeanEvent[]> {
  const db = await requireDb()
  return pgFacetCandidateEvents(db, q, cap, Date.now(), servingCutoffMs())
}

export async function setMeta(field: string, value: string): Promise<void> {
  const db = await requireDb()
  await pgSetMeta(db, field, value)
}

export async function getMeta(field: string): Promise<string | null> {
  const db = await requireDb()
  return pgGetMeta(db, field)
}

// The freshness stamp cannot double as this: it leases only REFRESH_MS, where a
// pipeline runs for minutes. SET NX PX, so a holder killed mid-pipeline
// releases on expiry; there is no unlock, the TTL is the contract. The one key
// not scoped by environment: it guards the writes to Postgres, and environments
// that share a redis URL may share a database too.
const INGEST_LEASE_KEY = `${BASE_KEY_PREFIX}:ingest-lease`

// 'error' is NOT the same as 'held': treating a failed write as a live lease
// would make the cron stand down silently and forever, hiding the outage.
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
// next cron tick standing down for the rest of the TTL.
export async function releaseIngestLease(): Promise<void> {
  const redis = await getRedisClient()
  if (!redis) return
  await redis.del(INGEST_LEASE_KEY).catch(() => undefined)
}

// Read-only probe for callers that must not *take* the lease.
export async function isIngestLeaseHeld(): Promise<boolean> {
  const redis = await getRedisClient()
  if (!redis) return false
  return (await redis.get(INGEST_LEASE_KEY).catch(() => null)) !== null
}

// Populated from env seeds and from DIDs discovered live on the firehose, so a
// repo seen once keeps getting fully re-synced regardless of firehose timing.
export async function addKnownRepo(did: string): Promise<void> {
  return addKnownRepos([did])
}

// Discovery registers hundreds of DIDs per sweep, which must be one statement.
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

// So the sweep picks only new or stale repos instead of re-pulling every known
// one.
export async function markRepoSynced(
  repo: string,
  atMs: number,
): Promise<void> {
  const key = repo.trim()
  if (!key) return
  const db = await requireDb()
  await pgMarkRepoSynced(db, key, atMs)
}

// Without reading the whole set (see pgRepoSweepCandidates).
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

// The PDS endpoint is re-checked once pdsAt ages past the TTL, so a migrated
// repo cannot pin to a retired host that still answers. `gen` pins the rev to
// STORE_GENERATION: a store that loses events loses its revs with them.
export type RepoState = {
  pds?: string
  // When the PDS endpoint was last resolved from the DID document (ms).
  pdsAt?: number
  rev?: string
  // The STORE_GENERATION whose complete walk stamped `rev` — see above.
  gen?: number
  // The rev is still stamped, so this is what tells the next unchanged-skip to
  // retry that one getRecord.
  presenceFailed?: true
}

export async function getRepoState(did: string): Promise<RepoState> {
  const key = did.trim()
  if (!key) return {}
  const db = await requireDb()
  return pgGetRepoState(db, key)
}

// One statement for the whole batch instead of one per repo on each worker's
// critical path. Scoped to the requested DIDs, since the set grows with
// discovery.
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

// The canonical copy lives in the venue's own repo; this mirror is what public
// pages read, since nothing else resolves arbitrary PDSes at request time.
export async function setVenuePresence(
  did: string,
  json: string,
): Promise<void> {
  const key = did.trim()
  if (!key) return
  const db = await requireDb()
  // Propagating on purpose: the backfill's presence heal reports 'failed' only
  // when this throws — a swallowed failure would be stamped as synced and never
  // revisited.
  await pgSetVenuePresence(db, key, json)
}

export async function getVenuePresence(did: string): Promise<string | null> {
  const key = did.trim()
  if (!key) return null
  const db = await requireDb()
  return pgGetVenuePresence(db, key)
}

// One query, because the verified tick is asked about every distinct publisher
// on a page of the feed. Only claimed repos are in the map.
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

// Deleting the presence record from the venue's repo must un-claim the page
// here too, so a mirror entry is never immortal.
export async function deleteVenuePresence(did: string): Promise<void> {
  const key = did.trim()
  if (!key) return
  const db = await requireDb()
  await pgDeleteVenuePresence(db, key)
}

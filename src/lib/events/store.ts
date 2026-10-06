import '@tanstack/react-start/server-only'
import { createClient } from 'redis'
import type { RedisClientType } from 'redis'
import {
  activityMember,
  activityMembersForUri,
  activityScore,
  deriveActivity,
  derivePostActivity,
  deriveRsvpActivity,
  membersForUris,
  parseActivityEntry,
  postedMembersFor,
  rsvpMembersFor,
} from '#/lib/activity/derive'
import { isIndexOnlyFilter } from './filter'
import {
  DEFAULT_EVENT_COLLECTIONS,
  atUri,
  envNumber,
  eventCollections,
  eventTimeMs,
  ingestCutoffMs,
  parseAtUri,
  startInstantMs,
} from './parse'
import type { ExtrasTarget } from './parse'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  UNDATED_SCORE,
  clampLimit,
  cursorOfFeedKey,
  decodeCursor,
  feedScore,
  feedScoreToT,
  sliceFeedKeys,
} from './page'
import { MAX_PREFIX, eventPrefixes, matchesQuery, queryTokens } from './text'
import type { FeedCursor, FeedKey } from './page'
import type { ActivityEntry } from '#/lib/activity/types'
import type { RsvpStatus } from '#/lib/rsvp/types'
import type { EventArtist, EventFilters, VenueEvent } from './types'

const KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'venue:v1'
const MAX_INDEXED = envNumber(process.env.REDIS_MAX_INDEXED, 5000)
const MAX_ACTIVITY = envNumber(process.env.REDIS_MAX_ACTIVITY, 500)

const REDIS_URL = process.env.REDIS_URL

type MemoryStore = {
  byUri: Map<string, VenueEvent>
  tagIndex: Map<string, Set<string>>
  extrasByTarget: Map<string, EventArtist[]>
  knownRepos: Set<string>
  repoSync: Map<string, number>
  repoState: Map<string, RepoState>
  meta: Record<string, string>
  venuePresence: Map<string, string>
  // Mirror the redis activity zsets: serialized entry → score, so re-adding
  // an identical member updates its score instead of duplicating.
  activity: Map<string, number>
  socialActivity: Map<string, number>
  // Mirrors the redis rsvp ref keys: `${actor}\u0000${rkey}` → subject uri,
  // so a delete (which carries no record body) can find the members to drop.
  rsvpRefs: Map<string, string>
  // Mirrors the redis post ref keys: same composite key → the exact
  // social-log member the post's upsert stored (members carry the snippet,
  // so they can't be re-derived from a bodyless delete commit).
  postRefs: Map<string, string>
}

const memoryKey = '__venue_events_memory_store__'
const clientKey = '__venue_events_redis_client__'
type G = typeof globalThis &
  Record<string, MemoryStore | Promise<RedisClientType> | undefined>

function memory(): MemoryStore {
  const g = globalThis as G
  const existing = g[memoryKey] as MemoryStore | undefined
  if (existing) return existing
  const created: MemoryStore = {
    byUri: new Map(),
    tagIndex: new Map(),
    extrasByTarget: new Map(),
    knownRepos: new Set(),
    repoSync: new Map(),
    repoState: new Map(),
    meta: {},
    venuePresence: new Map(),
    activity: new Map(),
    socialActivity: new Map(),
    rsvpRefs: new Map(),
    postRefs: new Map(),
  }
  g[memoryKey] = created
  return created
}

async function getClient(): Promise<RedisClientType | null> {
  if (!REDIS_URL) return null
  const g = globalThis as G
  const existing = g[clientKey] as Promise<RedisClientType> | undefined
  if (existing) return existing
  const pending = (async () => {
    const c: RedisClientType = createClient({ url: REDIS_URL })
    c.on('error', (err) => {
      console.error('[redis] client error', err)
    })
    await c.connect()
    return c
  })()
  g[clientKey] = pending
  try {
    return await pending
  } catch (err) {
    g[clientKey] = undefined
    throw err
  }
}

function eventKey(uri: string) {
  return `${KEY_PREFIX}:event:${uri}`
}
function tagKey(tag: string) {
  return `${KEY_PREFIX}:tag:${tag.toLowerCase()}`
}
// Extras are keyed by (did, rkey), not by event URI (VEN-847): a sidecar
// cannot know which event collection its target lives in, so a URI key
// forced one write per configured collection. The pair is unique per repo
// across collections, so every sidecar has exactly one home and the
// read-time join derives the key from the event's own did/rkey.
const EXTRAS_PREFIX = `${KEY_PREFIX}:extras:`
// Single identity string for a (did, rkey) pair, shared by the redis key and
// the memory map. The separator must be '/': it can appear in neither a did
// nor an rkey, while ':' is legal in both (did:web dids, rkey charset), so a
// colon join would let two distinct pairs collide on one key.
function extrasId(did: string, rkey: string) {
  return `${did}/${rkey}`
}
function extrasKeyOfId(eid: string) {
  return EXTRAS_PREFIX + eid
}
// Collections an existing key or indexed twin may live under: the defaults
// are unioned in so narrowing JETSTREAM_COLLECTIONS cannot blind a probe to
// state written under a de-configured default collection. Free under the
// default config, where the sets are equal.
function probeCollections(): string[] {
  return [...new Set([...DEFAULT_EVENT_COLLECTIONS, ...eventCollections()])]
}
function extrasKey(did: string, rkey: string) {
  return extrasKeyOfId(extrasId(did, rkey))
}
// The extras identity of an event URI, for the delete paths that only have
// the URI; null when it isn't a well-formed at:// record reference.
function extrasIdOfUri(uri: string): string | null {
  const id = parseAtUri(uri)
  return id ? extrasId(id.did, id.rkey) : null
}
function cidKey(uri: string) {
  return `${KEY_PREFIX}:cid:${uri}`
}
function textKey(prefix: string) {
  return `${KEY_PREFIX}:text:${prefix}`
}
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
const ORDER_KEY = `${KEY_PREFIX}:events:by-start`
// Feed-order index: the same members as ORDER_KEY, scored by the event's
// *start* instant instead of its retention time. The two cannot be one key.
// ORDER_KEY's score is eventTimeMs — the latest of start/end, which is what
// the ingest horizon and trimStore age out by — while the feed buckets and
// sorts by startInstantMs, so they disagree for exactly the events that
// matter most: a festival running right now scores by its end (future) but
// belongs in the past bucket, and an undated event scores 0 (oldest) but
// sorts last among the upcoming. Keeping a second zset is what lets a page be
// sliced out of redis instead of hauling every payload to sort in JS.
//
// The version suffix is load-bearing. rebuildFeedIndex gates on cardinality,
// so it fills members that are *missing* but never re-scores one that is
// present — unlike ORDER_KEY, which trimStore re-scores from the record for
// exactly that hazard. A full re-score per run would mean reading every
// payload every five minutes, which is the cost this index exists to avoid.
// So: any change to what feedScore computes must bump this version. A fresh
// key is empty, loadFeedPage declines until the backfill fills it, and the
// scan path serves correct pages meanwhile — instead of cursor pagination
// silently walking scores from the old definition with no self-heal and no
// signal. (The superseded key is left behind; delete it out of band.)
const FEED_KEY = `${KEY_PREFIX}:events:by-start-instant:v1`
// The modes present in the index, maintained at write time so the feed's
// first page can offer the mode picker's options without reading a single
// event body.
//
// Append-only: no removal path SREMs it, so a mode whose last event left the
// store is still offered. The cost is one picker option that matches nothing,
// which the empty-state copy already handles and the user can clear; the cost
// of keeping it exact would be a full scan per read, or a reference count on a
// three-value lexicon enum. `mode` is that enum (inperson, virtual, hybrid),
// so the set saturates rather than drifting.
//
// It heals the same way the tag sets do, and for the same reason: every
// upsert re-asserts its event's mode unconditionally, so a key lost to
// eviction refills from ordinary ingestion rather than needing a repair pass.
// What that does *not* cover is a store whose events were all written before
// this key existed — there is nothing left to re-upsert. rebuildFeedIndex
// fills it in the same pass that backfills the feed index, which is the
// migration path; until that first cron run the picker is empty. High-
// cardinality facets never come through here — they go through
// fetchFacetOptions.
const MODES_KEY = `${KEY_PREFIX}:modes`
const ACTIVITY_KEY = `${KEY_PREFIX}:activity`
// Social (actor-bearing) activity lives in its own zset so network RSVP
// volume competes with itself, never with event news: one popular event's
// RSVP burst must not evict added/cancelled entries. Each key carries its
// own MAX_ACTIVITY cap, and loadActivity pages them per category.
const SOCIAL_ACTIVITY_KEY = `${KEY_PREFIX}:activity:social`
const TAG_SET_KEY = `${KEY_PREFIX}:tags`
const META_KEY = `${KEY_PREFIX}:meta`
const REPOS_KEY = `${KEY_PREFIX}:repos`
const REPO_SYNC_KEY = `${KEY_PREFIX}:repo-sync`
const REPO_STATE_KEY = `${KEY_PREFIX}:repo-state`
const VENUE_PRESENCE_KEY = `${KEY_PREFIX}:venue-presence`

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

function orderScore(e: VenueEvent): number {
  // Shares the ingest horizon's notion of an event's time (see eventTimeMs),
  // so the zset score trimStore ages out by is the same time the gate admits
  // by — otherwise a live multi-day event admitted on its endsAt would carry
  // an old startsAt score and be the first thing evicted. Display order is
  // unaffected: readers re-sort in JS. No parseable timestamp scores 0 —
  // oldest, first to age out.
  return eventTimeMs(e) ?? 0
}

function parseEvent(raw: string | null | undefined): VenueEvent | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as VenueEvent
    // Stored payloads can predate the current schema (older writers, manual
    // repairs), so normalize the array fields the rest of the store dereferences.
    if (!Array.isArray(parsed.tags)) parsed.tags = []
    if (!Array.isArray(parsed.locations)) parsed.locations = []
    if (!Array.isArray(parsed.uris)) parsed.uris = []
    return parsed
  } catch {
    return null
  }
}

function parseArtists(raw: string | null | undefined): EventArtist[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as EventArtist[]
    return Array.isArray(parsed) && parsed.length ? parsed : null
  } catch {
    return null
  }
}

// Read-time join: overlay sidecar artists onto an event without mutating the
// stored event record. When the sidecar is absent we keep whatever artists the
// event itself carried (e.g. a locally-authored event), so the join never
// destroys data it did not add.
function mergeArtists(
  event: VenueEvent,
  artists: EventArtist[] | null | undefined,
): VenueEvent {
  if (artists?.length) return { ...event, artists }
  return event
}

async function joinArtists(
  redis: RedisClientType,
  events: VenueEvent[],
): Promise<VenueEvent[]> {
  if (!events.length) return events
  const extras = await redis.mGet(events.map((e) => extrasKey(e.did, e.rkey)))
  return events.map((e, i) => mergeArtists(e, parseArtists(extras[i])))
}

// Memory-path twin of joinArtists, so the (did, rkey) keying is encoded in
// one place instead of once per reader.
function joinMemoryArtists(m: MemoryStore, e: VenueEvent): VenueEvent {
  return mergeArtists(e, m.extrasByTarget.get(extrasId(e.did, e.rkey)))
}

// The event record and its extras sidecar live in disjoint keys and are never
// merged at write time. Both sides may arrive in any order (or concurrently)
// during replay; because their writes touch different keys there is no
// read-modify-write race, and `loadAll`/`loadByTag` recombine them at read.
export async function upsertEvent(event: VenueEvent): Promise<void> {
  return upsertEvents([event])
}

// Keep a serialized-member map a faithful zset model: identical members
// re-score, and the oldest falls off past the capacity bound. One insert
// can overflow by at most one, so eviction is a single min-score scan.
function pushBoundedMember(
  map: Map<string, number>,
  entry: ActivityEntry,
): void {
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

// Mirror of the redis removal paths: an event leaving the store takes its
// activity members with it — the event kinds by enumeration, the social
// members (whose actors can't be enumerated) by scanning the bounded social
// log — so neither log pages over permanently unjoinable entries.
function removeActivityMemory(m: MemoryStore, uri: string): void {
  for (const member of activityMembersForUri(uri)) m.activity.delete(member)
  const social = membersForUris([...m.socialActivity.keys()], new Set([uri]))
  for (const member of social) m.socialActivity.delete(member)
}

function upsertEventMemory(m: MemoryStore, stored: VenueEvent): void {
  const existing = m.byUri.get(stored.uri)
  if (existing) {
    for (const t of existing.tags) {
      m.tagIndex.get(t.toLowerCase())?.delete(stored.uri)
    }
  }
  m.byUri.set(stored.uri, stored)
  for (const t of stored.tags) {
    const key = t.toLowerCase()
    let set = m.tagIndex.get(key)
    if (!set) {
      set = new Set()
      m.tagIndex.set(key, set)
    }
    set.add(stored.uri)
  }
}

// Pipeline-size bound: one MGET of existing payloads plus one MULTI of writes
// per chunk, instead of a GET + MULTI round trip per record (what made the
// listRecords backfill O(2n) redis round trips in the record count).
// Deliberately small. Per-key aggregation below collapses the *shared* index
// keys (tags, short title prefixes) into one command each, but the long
// prefixes of a description are event-specific and aggregate with nothing, so
// the command count still scales with chunk × distinct prefixes per event. 25
// keeps one MULTI in the low thousands of commands for description-heavy
// records while still cutting round trips ~25x versus one per record.
const UPSERT_CHUNK = 25

export async function upsertEvents(
  events: VenueEvent[],
  nowMs: number = Date.now(),
): Promise<void> {
  if (!events.length) return
  // Dedupe within the batch (last write wins) so the tag/text diff for each
  // URI runs once against the pre-batch payload, not a half-applied one.
  const byUri = new Map<string, VenueEvent>()
  for (const event of events) {
    byUri.set(event.uri, { ...event, tags: normalizeTags(event.tags) })
  }
  const batch = [...byUri.values()]

  const redis = await getClient()
  if (!redis) {
    const m = memory()
    for (const stored of batch) {
      const entry = deriveActivity(m.byUri.get(stored.uri), stored, nowMs)
      upsertEventMemory(m, stored)
      if (entry) pushBoundedMember(m.activity, entry)
    }
    return
  }

  for (let start = 0; start < batch.length; start += UPSERT_CHUNK) {
    const chunk = batch.slice(start, start + UPSERT_CHUNK)
    const existingRaw = await redis.mGet(chunk.map((e) => eventKey(e.uri)))
    // Aggregate the tag/text index diffs per key across the chunk, so the
    // pipeline carries one variadic SADD/SREM per distinct key. Events from
    // one repo share most prefixes; without this, a chunk of
    // description-heavy events queues one command per record × prefix —
    // easily six figures in a single MULTI.
    const removals = new Map<string, string[]>()
    const additions = new Map<string, string[]>()
    const tagNames = new Set<string>()
    const zAdds: Array<{ score: number; value: string }> = []
    const feedAdds: Array<{ score: number; value: string }> = []
    const modeNames = new Set<string>()
    const activityAdds: Array<{ score: number; value: string }> = []
    const push = (map: Map<string, string[]>, key: string, member: string) => {
      const arr = map.get(key)
      if (arr) arr.push(member)
      else map.set(key, [member])
    }
    const pipe = redis.multi()
    for (let i = 0; i < chunk.length; i++) {
      const stored = chunk[i]
      const existing = parseEvent(existingRaw[i])
      // Diff tags against the pre-batch payload so a retagged event leaves its
      // old tag sets. Only the *removals* are diffed: additions are re-asserted
      // on every upsert, because loadEventsByTag has no full-scan fallback
      // (unlike searchEventsByText), so an evicted tag set that a re-upsert
      // declined to repair would leave that tag's view permanently short an
      // event. Re-asserting costs no extra command — members are aggregated
      // per key below.
      const prevTags = new Set(
        (existing?.tags ?? []).map((t) => t.toLowerCase()),
      )
      const nextTags = new Set(stored.tags.map((t) => t.toLowerCase()))
      for (const t of prevTags) {
        if (!nextTags.has(t)) push(removals, tagKey(t), stored.uri)
      }
      for (const t of stored.tags) {
        push(additions, tagKey(t), stored.uri)
        tagNames.add(t)
      }
      // Keep the text prefix index in sync by diffing against the previous
      // payload, so renamed events don't keep matching their old tokens.
      const prev = existing ? eventPrefixes(existing) : new Set<string>()
      const next = eventPrefixes(stored)
      for (const p of prev) {
        if (!next.has(p)) push(removals, textKey(p), stored.uri)
      }
      for (const p of next) {
        if (!prev.has(p)) push(additions, textKey(p), stored.uri)
      }
      pipe.set(eventKey(stored.uri), JSON.stringify(stored))
      zAdds.push({ score: orderScore(stored), value: stored.uri })
      feedAdds.push({ score: feedScore(stored.startsAt), value: stored.uri })
      if (stored.mode) modeNames.add(stored.mode)
      // The activity log rides the same chunk read: `existing` is the
      // pre-batch payload, so add-vs-update classification costs no extra
      // round trip. Re-walked unchanged records derive to null.
      const entry = deriveActivity(existing, stored, nowMs)
      if (entry) {
        // Member excludes the timestamp (the score carries it), so a
        // replayed or repeated write re-scores the one existing member
        // instead of stacking duplicate feed items (see activityMember).
        activityAdds.push({
          score: activityScore(entry),
          value: activityMember(entry),
        })
      }
    }
    // Removals before additions: a member in both (impossible per event, but
    // cheap to guarantee) must end present.
    for (const [key, members] of removals) pipe.sRem(key, members)
    for (const [key, members] of additions) pipe.sAdd(key, members)
    if (zAdds.length) pipe.zAdd(ORDER_KEY, zAdds)
    if (feedAdds.length) pipe.zAdd(FEED_KEY, feedAdds)
    if (modeNames.size) pipe.sAdd(MODES_KEY, [...modeNames])
    if (tagNames.size) pipe.sAdd(TAG_SET_KEY, [...tagNames])
    if (activityAdds.length) {
      pipe.zAdd(ACTIVITY_KEY, activityAdds)
      // Capacity bound inline with the write — the log must not grow
      // unboundedly between trimStore sweeps during a large backfill.
      pipe.zRemRangeByRank(ACTIVITY_KEY, 0, -(MAX_ACTIVITY + 1))
    }
    await pipe.exec()
  }
}

// Newest-first page of the activity log, merged across the event and social
// zsets. The limit applies per category — a network-wide RSVP burst can
// outnumber event news at the head of a merged ranking, and a single shared
// page would leave the feed's EVENTS tab empty while event entries sit just
// past the cut. Entries are not joined to events here: the log may
// reference events that were since deleted or aged out, and the read path
// drops those at hydration instead of the store scanning members on every
// event removal.
export async function loadActivity(limit = 100): Promise<ActivityEntry[]> {
  if (limit <= 0) return []
  const redis = await getClient()
  let raw: Array<{ value: string; score: number }>
  if (redis) {
    const [events, social] = await Promise.all([
      redis.zRangeWithScores(ACTIVITY_KEY, 0, limit - 1, { REV: true }),
      redis.zRangeWithScores(SOCIAL_ACTIVITY_KEY, 0, limit - 1, { REV: true }),
    ])
    raw = [...events, ...social]
  } else {
    const m = memory()
    const top = (map: Map<string, number>) =>
      [...map.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([value, score]) => ({ value, score }))
    raw = [...top(m.activity), ...top(m.socialActivity)]
  }
  return raw
    .sort((a, b) => b.score - a.score)
    .map((m) => parseActivityEntry(m.value, m.score))
    .filter((e): e is ActivityEntry => e !== null)
}

// Social members stranded by an RSVP write racing their event's removal in
// one replay sweep (the two paths are not mutually ordered) are invisible
// to readers — joinActivity drops them — but occupy capacity. One sweep per
// trim bounds their lifetime to the cron interval.
async function pruneUnjoinableSocial(redis: RedisClientType): Promise<void> {
  const members = await redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1)
  if (!members.length) return
  const uris = new Set<string>()
  for (const raw of members) {
    const entry = parseActivityEntry(raw, 0)
    if (entry) uris.add(entry.uri)
  }
  const list = [...uris]
  if (!list.length) return
  const values = await redis.mGet(list.map(eventKey))
  const gone = new Set(list.filter((_, i) => !values[i]))
  if (!gone.size) return
  const stranded = membersForUris(members, gone)
  if (stranded.length) await redis.zRem(SOCIAL_ACTIVITY_KEY, stranded)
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
  const redis = await getClient()
  if (!redis) {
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
    if (!entry || !m.byUri.has(uri)) {
      m.rsvpRefs.delete(refKey)
      return
    }
    pushBoundedMember(m.socialActivity, entry)
    m.rsvpRefs.set(refKey, uri)
    return
  }
  const key = rsvpKey(actor, rkey)
  const [prevUri, exists] = await Promise.all([
    redis.get(key),
    entry ? redis.exists(eventKey(uri)) : Promise.resolve(0),
  ])
  const addable = entry !== null && exists !== 0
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
  const redis = await getClient()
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
  const redis = await getClient()
  if (!redis) {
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
    if (!m.byUri.has(uri)) {
      m.postRefs.delete(refKey)
      return
    }
    pushBoundedMember(m.socialActivity, entry)
    m.postRefs.set(refKey, member)
    return
  }
  const key = postKey(actor, rkey)
  // The full (capacity-bounded) social log rides the read so the write can
  // enforce one live posted member per (actor, event) — the reader dedups
  // to one item anyway, and without this a post-spamming actor's members
  // would evict everyone else's. Quoting posts are rare enough that the
  // extra range read costs nothing at the volume this path sees.
  const [prev, exists, socialMembers] = await Promise.all([
    redis.get(key),
    redis.exists(eventKey(uri)),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
  ])
  const sameSubject = postedMembersFor(socialMembers, actor, uri)
  const addable = exists !== 0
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
  const redis = await getClient()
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
// The sidecar may arrive before its event during replay, so it is stored in
// its own key and only combined with the event at read time.
export async function upsertExtras(
  target: ExtrasTarget,
  artists: EventArtist[],
): Promise<void> {
  if (!artists.length) {
    await deleteExtras(target)
    return
  }
  const redis = await getClient()
  if (!redis) {
    memory().extrasByTarget.set(extrasId(target.did, target.rkey), artists)
    return
  }
  await redis.set(extrasKey(target.did, target.rkey), JSON.stringify(artists))
}

export async function deleteExtras(target: ExtrasTarget): Promise<void> {
  const redis = await getClient()
  if (!redis) {
    memory().extrasByTarget.delete(extrasId(target.did, target.rkey))
    return
  }
  const keys = [extrasKey(target.did, target.rkey)]
  // Until the one-time key migration has swept (see migrateExtrasKeys), the
  // same sidecar may still sit under its legacy URI-shaped fan-out keys. A
  // delete that cleared only the new key would leave those for a retried
  // migration to NX-promote — resurrecting artists the publisher deleted —
  // so they are reclaimed here too. Self-retiring: once the migration stamp
  // has been seen the extra key names stop being sent.
  if (!extrasMigratedMemo) {
    for (const c of probeCollections()) {
      keys.push(extrasKeyOfId(atUri(target.did, c, target.rkey)))
    }
  }
  await redis.del(keys)
}

// One-time rewrite of pre-VEN-847 extras keys, which carried the full event
// URI (`extras:at://…`) and were fanned out by applyCommit to one key per
// configured collection. A rewrite — not just a prefix bump — because the
// backfill's rev-skip never re-walks an unchanged repo, so dropping the old
// keys on the floor would lose its artists from every read until the repo
// next published.
//
// Only a legacy key whose exact event URI is currently indexed moves. The
// fan-out's orphan copies can be stale (the old backfill refreshed only the
// narrowed real key) or publisher-deleted (an emptied sidecar removed the
// real key and left the orphan), so letting arbitrary SCAN order pick a
// winner could resurrect artists the real key no longer vouches for. A
// dropped non-indexed copy is only ever missed by a repo that has never
// been walked, and that repo's first walk rewrites its sidecars. NX keeps a
// post-deploy write (already in the new shape) authoritative over any
// legacy copy. Gated on a meta field plus a process memo, so steady-state
// cost is zero; until the first post-deploy sweep runs this, reads miss the
// legacy keys — a one-time artist gap of at most one cron interval.
const EXTRAS_MIGRATED_META = 'extrasKeyedByDidRkey'
const LEGACY_EXTRAS_PREFIX = `${EXTRAS_PREFIX}at://`
let extrasMigratedMemo = false

export async function migrateExtrasKeys(): Promise<number> {
  const redis = await getClient()
  if (!redis) return 0
  if (extrasMigratedMemo) return 0
  if (await getMeta(EXTRAS_MIGRATED_META)) {
    extrasMigratedMemo = true
    return 0
  }
  let moved = 0
  for await (const keys of redis.scanIterator({
    MATCH: `${LEGACY_EXTRAS_PREFIX}*`,
    COUNT: 500,
  })) {
    if (!keys.length) continue
    const uris = keys.map((k) => k.slice(EXTRAS_PREFIX.length))
    const [indexed, payloads] = await Promise.all([
      redis.mGet(uris.map(eventKey)),
      redis.mGet(keys),
    ])
    const pipe = redis.multi()
    const setAt: number[] = []
    let op = 0
    for (let i = 0; i < keys.length; i++) {
      const eid = extrasIdOfUri(uris[i])
      const payload = payloads[i]
      if (eid && payload && indexed[i]) {
        pipe.set(extrasKeyOfId(eid), payload, { condition: 'NX' })
        setAt.push(op++)
      }
      // The legacy key is reclaimed either way: moved, superseded by a
      // post-deploy write, orphaned, or unparseable.
      pipe.del(keys[i])
      op++
    }
    const replies: unknown[] = await pipe.exec()
    // A rejected NX set replies null; anything else means the key landed.
    for (const i of setAt) if (replies[i] != null) moved++
  }
  await setMeta(EXTRAS_MIGRATED_META, '1')
  extrasMigratedMemo = true
  return moved
}

// Persist a recovered cid (the RSVP write path fetches it from the owning
// PDS — see resolveSubject). Like the extras sidecar, it lives in its own
// key rather than being written back into the event payload: jetstream's
// upsertEvent may commit a newer version of the record between a read and a
// write here, and a read-modify-write of the event key would revert that
// update while leaving the tag/text indexes pointing at the new one. An
// inline cid always wins at read time, so the sidecar only ever fills gaps.
export async function setEventCid(uri: string, cid: string): Promise<void> {
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    const existing = m.byUri.get(uri)
    if (existing && !existing.cid) m.byUri.set(uri, { ...existing, cid })
    return
  }
  // Existence probe only bounds orphan keys (a concurrent delete can still
  // strand one, which deleteEvent/removeIndexed clean up); correctness does
  // not depend on it because the event key itself is never written.
  if (!(await redis.exists(eventKey(uri)))) return
  await redis.set(cidKey(uri), cid)
}

// URIs of same-(did, rkey) events in the *other* configured collections.
// The extras key is shared across collections, so a delete path may only
// reclaim it when none of these twins is still indexed — a rewrite cannot be
// counted on to heal a premature drop, because the backfill rev-skips a repo
// that hasn't published since its last walk.
function siblingUris(uri: string): string[] {
  const id = parseAtUri(uri)
  if (!id) return []
  return probeCollections()
    .filter((c) => c !== id.collection)
    .map((c) => atUri(id.did, c, id.rkey))
}

export async function deleteEvent(uri: string): Promise<void> {
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    const existing = m.byUri.get(uri)
    if (existing) {
      for (const t of existing.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(uri)
      }
    }
    m.byUri.delete(uri)
    const eid = extrasIdOfUri(uri)
    if (eid && !siblingUris(uri).some((s) => m.byUri.has(s))) {
      m.extrasByTarget.delete(eid)
    }
    removeActivityMemory(m, uri)
    return
  }
  // Social members carry an actor and can't be enumerated like the event
  // kinds; one read of the capacity-bounded social log finds them.
  const siblings = siblingUris(uri)
  const [existingRaw, socialMembers, siblingRaws] = await Promise.all([
    redis.get(eventKey(uri)),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
    siblings.length ? redis.mGet(siblings.map(eventKey)) : Promise.resolve([]),
  ])
  const existing = parseEvent(existingRaw)
  const socialDrops = membersForUris(socialMembers, new Set([uri]))
  const pipe = redis.multi()
  pipe.del(eventKey(uri))
  const eid = extrasIdOfUri(uri)
  if (eid && !siblingRaws.some(Boolean)) pipe.del(extrasKeyOfId(eid))
  pipe.del(cidKey(uri))
  pipe.zRem(ORDER_KEY, uri)
  pipe.zRem(FEED_KEY, uri)
  pipe.zRem(ACTIVITY_KEY, activityMembersForUri(uri))
  if (socialDrops.length) pipe.zRem(SOCIAL_ACTIVITY_KEY, socialDrops)
  if (existing) {
    for (const t of existing.tags) pipe.sRem(tagKey(t), uri)
    for (const p of eventPrefixes(existing)) pipe.sRem(textKey(p), uri)
  }
  await pipe.exec()
}

// Bound the store two ways: by age — events whose time has fallen behind the
// ingest horizon are evicted, which is what turns "max ~2 months" from an
// ingest-only filter into a store invariant (indexed events age out, and a
// stale copy left behind by a gated-out update eventually leaves too) — and
// by count, as a capacity backstop against a flood of in-horizon records.
export async function trimStore(nowMs: number = Date.now()): Promise<void> {
  const cutoffMs = ingestCutoffMs(nowMs)
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    // Age first, then capacity on what remains — the same order as the redis
    // path, so the memory store stays a faithful model of it (the capacity
    // overflow is what clears repo revs, and computing it pre-age would clear
    // revs redis would keep).
    const arr = [...m.byUri.values()]
      .sort((a, b) => orderScore(b) - orderScore(a))
      .filter((e) => orderScore(e) >= cutoffMs)
    const overflow = arr.slice(MAX_INDEXED)
    const drop = new Set([
      ...[...m.byUri.values()].filter((e) => orderScore(e) < cutoffMs),
      ...overflow,
    ])
    for (const e of drop) {
      m.byUri.delete(e.uri)
      removeActivityMemory(m, e.uri)
      for (const t of e.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(e.uri)
      }
    }
    // After the byUri deletes, so a same-(did, rkey) twin that survived the
    // trim (in another collection) keeps the shared extras.
    for (const e of drop) {
      if (!siblingUris(e.uri).some((s) => m.byUri.has(s))) {
        m.extrasByTarget.delete(extrasId(e.did, e.rkey))
      }
    }
    // Activity shares the ingest horizon: entries about events old enough
    // to age out of the store are no longer news.
    for (const [member, score] of m.activity) {
      if (score < cutoffMs) m.activity.delete(member)
    }
    for (const [member, score] of m.socialActivity) {
      if (score < cutoffMs) m.socialActivity.delete(member)
    }
    // Social members stranded by a write racing their event's removal (the
    // replay loop doesn't order the two) are pruned here, bounding how long
    // they occupy capacity to one sweep interval.
    const gone = new Set<string>()
    for (const member of m.socialActivity.keys()) {
      const entry = parseActivityEntry(member, 0)
      if (entry && !m.byUri.has(entry.uri)) gone.add(entry.uri)
    }
    if (gone.size) {
      const stranded = membersForUris([...m.socialActivity.keys()], gone)
      for (const member of stranded) m.socialActivity.delete(member)
    }
    // Same as the redis path: drop only the rev of a capacity-evicted repo,
    // keeping its resolved endpoint.
    for (const did of didsOfUris(overflow.map((e) => e.uri))) {
      const state = m.repoState.get(did)
      if (!state?.rev) continue
      const { rev: _rev, ...rest } = state
      if (rest.pds) m.repoState.set(did, rest)
      else m.repoState.delete(did)
    }
    return
  }
  // Aged entries first; the capacity check then runs on what remains. The
  // score is orderScore, which matches the ingest gate's eventTimeMs — but
  // scores written before a scoring change can lag the stored record (e.g. a
  // pre-change startsAt score on a festival that is still running), so each
  // candidate is re-checked against the record itself: survivors are
  // re-scored in place instead of evicted, which also keeps the redis path
  // consistent with the memory path's live recomputation.
  // Activity shares the ingest horizon: entries about events old enough to
  // age out of the store are no longer news.
  await redis.zRemRangeByScore(ACTIVITY_KEY, '-inf', `(${cutoffMs}`)
  await redis.zRemRangeByScore(SOCIAL_ACTIVITY_KEY, '-inf', `(${cutoffMs}`)
  await pruneUnjoinableSocial(redis)
  const aged = await redis.zRangeByScore(ORDER_KEY, '-inf', `(${cutoffMs}`)
  if (aged.length) {
    const values = await redis.mGet(aged.map(eventKey))
    const drop: string[] = []
    const rescore = redis.multi()
    let rescored = 0
    for (let i = 0; i < aged.length; i++) {
      const ev = parseEvent(values[i])
      const t = ev ? eventTimeMs(ev) : null
      if (t !== null && t >= cutoffMs) {
        rescore.zAdd(ORDER_KEY, { score: t, value: aged[i] })
        rescored++
      } else {
        drop.push(aged[i])
      }
    }
    if (rescored > 0) await rescore.exec()
    await removeIndexed(redis, drop)
  }
  const size = await redis.zCard(ORDER_KEY)
  if (size <= MAX_INDEXED) return
  const stale = await redis.zRange(ORDER_KEY, 0, size - MAX_INDEXED - 1)
  await removeIndexed(redis, stale)
  // Capacity eviction (unlike age eviction) drops events a repo walk would
  // re-ingest, so the evicted repos' cached revs must go with them — the
  // rev-skip's invariant is "a matching rev means the index already holds
  // everything that walk saw", and these URIs just broke it. Aged-out events
  // are behind the ingest horizon; a re-walk would skip them anyway.
  //
  // Accepted cost: a store held permanently over MAX_INDEXED invalidates the
  // same oldest-event repos on every trim, so those repos re-walk every
  // sweep — the rev-skip stops paying off for exactly the history-heavy
  // repos. Correctness wins over the saved walk here: the alternative keeps a
  // rev that claims coverage of events no longer indexed, which is invisible
  // and permanent. The real fix is to stop evicting at capacity (raise
  // REDIS_MAX_INDEXED, or shrink the ingest horizon so the age pass does the
  // work), not to keep a lying rev.
  //
  // Only the rev is dropped: the cached pds/pdsAt stay valid (nothing about
  // the eviction says the repo moved), and dropping the whole field would
  // re-pay a PLC round trip per affected repo per sweep — in the very steady
  // state this comment accepts.
  const dids = didsOfUris(stale)
  if (!dids.length) return
  const states = await redis.hmGet(REPO_STATE_KEY, dids)
  const pipe = redis.multi()
  let queued = 0
  for (let i = 0; i < dids.length; i++) {
    const state = parseRepoState(states[i])
    if (state.rev === undefined) continue
    delete state.rev
    queued++
    if (state.pds) pipe.hSet(REPO_STATE_KEY, dids[i], JSON.stringify(state))
    else pipe.hDel(REPO_STATE_KEY, dids[i])
  }
  if (queued > 0) await pipe.exec()
}

function didsOfUris(uris: string[]): string[] {
  const dids = new Set<string>()
  for (const uri of uris) {
    if (!uri.startsWith('at://')) continue
    const did = uri.slice('at://'.length).split('/')[0]
    if (did) dids.add(did)
  }
  return [...dids]
}

async function removeIndexed(
  redis: RedisClientType,
  uris: string[],
): Promise<void> {
  if (!uris.length) return
  // Same-(did, rkey) twins outside this batch: if one is still indexed, the
  // shared extras key stays. Twins inside the batch are leaving too, so they
  // don't count as survivors.
  const removing = new Set(uris)
  const siblingsOf = uris.map((u) =>
    siblingUris(u).filter((s) => !removing.has(s)),
  )
  const siblingProbe = [...new Set(siblingsOf.flat())]
  // One scan of the capacity-bounded social log covers the whole batch's
  // social members (actor-bearing, unenumerable).
  const [values, socialMembers, siblingRaws] = await Promise.all([
    redis.mGet(uris.map(eventKey)),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
    siblingProbe.length
      ? redis.mGet(siblingProbe.map(eventKey))
      : Promise.resolve([]),
  ])
  const liveSiblings = new Set(
    siblingProbe.filter((_, i) => Boolean(siblingRaws[i])),
  )
  const socialDrops = membersForUris(socialMembers, new Set(uris))
  const pipe = redis.multi()
  if (socialDrops.length) pipe.zRem(SOCIAL_ACTIVITY_KEY, socialDrops)
  for (let i = 0; i < uris.length; i++) {
    const uri = uris[i]
    pipe.del(eventKey(uri))
    const eid = extrasIdOfUri(uri)
    if (eid && !siblingsOf[i].some((s) => liveSiblings.has(s))) {
      pipe.del(extrasKeyOfId(eid))
    }
    pipe.del(cidKey(uri))
    pipe.zRem(ORDER_KEY, uri)
    pipe.zRem(FEED_KEY, uri)
    // An evicted event's activity goes with it — otherwise recent entries
    // for capacity-evicted events sit unjoinable at the top of the log,
    // shrinking every page the feed loads.
    pipe.zRem(ACTIVITY_KEY, activityMembersForUri(uri))
    const ev = parseEvent(values[i])
    if (ev) {
      for (const t of ev.tags) pipe.sRem(tagKey(t), uri)
      for (const p of eventPrefixes(ev)) pipe.sRem(textKey(p), uri)
    }
  }
  await pipe.exec()
}

export async function loadAllEvents(): Promise<VenueEvent[]> {
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    return [...m.byUri.values()].map((e) => joinMemoryArtists(m, e))
  }
  const uris = await redis.zRange(ORDER_KEY, 0, -1, { REV: true })
  if (!uris.length) return []
  const values = await redis.mGet(uris.map(eventKey))
  const out: VenueEvent[] = []
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed) out.push(parsed)
  }
  return joinArtists(redis, out)
}

// Cheap cardinality probe (zCard) so freshness checks don't have to haul the
// whole index out of redis just to learn whether it is empty.
export async function countEvents(): Promise<number> {
  const redis = await getClient()
  if (!redis) return memory().byUri.size
  return redis.zCard(ORDER_KEY)
}

// The modes present in the index (see MODES_KEY), for the feed's mode picker.
export async function loadModes(): Promise<string[]> {
  const redis = await getClient()
  if (!redis) {
    const modes = new Set<string>()
    for (const e of memory().byUri.values()) if (e.mode) modes.add(e.mode)
    return [...modes].sort()
  }
  const members = await redis.sMembers(MODES_KEY)
  return members.filter((m) => m !== MODES_BUILT_MARKER).sort()
}

// One page of the feed, read without hauling the index out of redis.
//
// `null` means "this request is not servable from the indexes" and the caller
// must fall back to the load-everything path. That is the contract rather
// than a silent partial answer, because the fallback is still correct for
// every case — it is only slow — so the fast path is free to decline anything
// it cannot answer exactly: payload-dependent filters (see
// isIndexOnlyFilter), a feed index that has not finished backfilling, and the
// text index's pre-index self-heal.
export type FeedPage = {
  events: VenueEvent[]
  nextCursor: string | null
  matched: number
  total: number
  modes: string[]
}

// Index sets to intersect for these filters, or null when nothing narrows
// (the whole feed). Mirrors searchEvents/filterEvents: a `q` goes through the
// token-prefix sets, a `tag` through its tag set, and both intersect — which
// the scan path reaches by narrowing on `q` and re-checking the tag in
// filterEvents, for the same result.
function narrowingKeys(filters: EventFilters): string[] | null {
  const keys: string[] = []
  const q = filters.q?.trim()
  if (q) keys.push(...indexTokens(q).map(textKey))
  const tag = filters.tag?.trim()
  if (tag && tag !== 'all') keys.push(tagKey(tag))
  return keys.length ? keys : null
}

// The next `want` sort keys after `after` in feed order, straight out of the
// feed-order index. Upcoming events are the score range [nowMs, +inf] and
// past events [-inf, nowMs) — walked in that order, which is the feed's
// bucket order — and within a range redis orders by (score, member bytes),
// which is exactly compareKeys. So the walk emits feed order natively and
// never reads a payload.
//
// Scores come back WITHSCORES rather than being re-read, because the page's
// next cursor is built from the last key of the window: deriving it from the
// last hydrated *event* instead would hand back a null cursor whenever a
// window's payloads all vanished concurrently, stalling the infinite scroll
// with candidates still to come.
async function walkFeedKeys(
  redis: RedisClientType,
  nowMs: number,
  after: FeedCursor | null,
  want: number,
): Promise<FeedKey[]> {
  const buckets: Array<{
    bucket: 0 | 1
    min: number | string
    max: number | string
  }> = [
    { bucket: 0, min: nowMs, max: '+inf' },
    { bucket: 1, min: '-inf', max: `(${nowMs}` },
  ]
  const out: FeedKey[] = []
  for (const range of buckets) {
    if (out.length >= want) break
    // The cursor's bucket is behind this one, so this whole range precedes it.
    if (after && after.bucket > range.bucket) continue
    let min = range.min
    let offset = 0
    if (after && after.bucket === range.bucket) {
      // Resume inside the cursor's own score. Equal scores order by member in
      // both redis and compareKeys, so the members of that score at or before
      // the cursor uri are exactly what the range has to skip. The run is read
      // in full to count them: normally one member, and bounded in the worst
      // case (every undated event shares UNDATED_SCORE) by a single read of
      // uris with no payloads attached.
      const score =
        after.t === Number.POSITIVE_INFINITY ? UNDATED_SCORE : after.t
      const run = await redis.zRangeByScore(FEED_KEY, score, score)
      offset = run.filter((uri) => uri <= after.uri).length
      min = score
    }
    const page = await redis.zRangeByScoreWithScores(FEED_KEY, min, range.max, {
      LIMIT: { offset, count: want - out.length },
    })
    for (const m of page) {
      out.push({ t: feedScoreToT(m.score), uri: m.value })
    }
  }
  return out
}

// Hydrate an ordered uri window into events, preserving the order. A uri with
// no payload is dropped rather than faked: the two keys are written in one
// MULTI, so a hole means a concurrent removal. Dropping one shortens the page
// without breaking it, because the next cursor comes from the window's last
// *sort key*, not from the last event — so the following page resumes past the
// hole even if the whole window turned out to be holes.
async function hydrateWindow(
  redis: RedisClientType,
  uris: string[],
): Promise<VenueEvent[]> {
  if (!uris.length) return []
  const values = await redis.mGet(uris.map(eventKey))
  const out: VenueEvent[] = []
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed) out.push(parsed)
  }
  return joinArtists(redis, out)
}

// `nowMs` must be the clock the cursor pinned (see FeedCursor) — fetchEvents
// reads it off the cursor for exactly that reason. The cursor itself is
// decoded here rather than passed in alongside: taking both let a caller hand
// over a cursor and a disagreeing decode, and the two branches below read
// different ones — a mismatch would have silently re-served page one with its
// own cursor back, which is a `getNextPageParam` that never terminates.
export async function loadFeedPage(
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<FeedPage | null> {
  const after = decodeCursor(opts.cursor)
  // mode/artist/location/geo are only decidable from a payload, so they would
  // need the whole candidate set read anyway — and `matched` could not be
  // counted without it.
  if (!isIndexOnlyFilter(filters)) return null
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const q = filters.q?.trim()
  // Tokens longer than the index's prefix length were truncated for the
  // lookup, so the candidates are a superset that only a payload re-check can
  // narrow (see hydrateIndexCandidates) — and `matched` would overcount.
  if (q && queryTokens(q).some((t) => t.length > MAX_PREFIX)) return null

  const redis = await getClient()
  if (!redis) return memoryFeedPage(filters, opts, nowMs, limit)

  // Both cardinalities are independent of each other and of the page, so they
  // travel with the first round trip rather than adding two to it. The mode
  // set joins them only on the first page: fetchEvents discards `modes` for
  // cursor pages, so reading it per scroll page would be a wasted round trip
  // in a change whose point is removing them.
  const wantSummary = !opts.cursor
  const [total, feedCard, modes] = await Promise.all([
    redis.zCard(ORDER_KEY),
    redis.zCard(FEED_KEY),
    wantSummary ? loadModes() : [],
  ])
  if (total === 0) return emptyPage(0, modes)
  // A short feed index would silently drop the events missing from it. Decline
  // until the backfill (rebuildFeedIndex, run by the ingest pipeline) catches
  // up; the scan path answers correctly meanwhile.
  if (feedCard < total) return null

  const narrowing = narrowingKeys(filters)
  let window: FeedKey[]
  let hasMore: boolean
  let matched: number
  if (narrowing) {
    const candidates =
      narrowing.length === 1
        ? await redis.sMembers(narrowing[0])
        : await redis.sInter(narrowing)
    // An empty intersection is ambiguous for a text query: events written
    // before the prefix index existed have no entries, which searchEventsByText
    // answers with a full scan. Only the scan can tell that apart from a
    // genuinely empty result, so hand it back.
    if (!candidates.length) return q ? null : emptyPage(total, modes)
    const scores = await redis.zmScore(FEED_KEY, candidates)
    const keys: FeedKey[] = []
    for (let i = 0; i < candidates.length; i++) {
      const score = scores[i]
      // A candidate missing from the feed index is an index entry for an event
      // that is gone; the readiness check above means it cannot be a backfill
      // gap.
      if (score === null) continue
      keys.push({ t: feedScoreToT(score), uri: candidates[i] })
    }
    matched = keys.length
    const slice = sliceFeedKeys(keys, { cursor: opts.cursor, limit }, nowMs)
    window = slice.keys
    hasMore = slice.hasMore
  } else {
    // Nothing narrows: every indexed event matches, so the count is the index's
    // own cardinality and the window comes straight off the zset.
    matched = total
    const walked = await walkFeedKeys(redis, nowMs, after, limit + 1)
    hasMore = walked.length > limit
    window = walked.slice(0, limit)
  }

  const events = await hydrateWindow(
    redis,
    window.map((k) => k.uri),
  )
  // From the window's last sort key, not the last hydrated event: a window
  // whose payloads all vanished concurrently would otherwise hand back a null
  // cursor and strand the rest of the feed for that session.
  const last = window.at(-1)
  return {
    events,
    nextCursor: hasMore && last ? cursorOfFeedKey(last, nowMs) : null,
    matched,
    total,
    modes,
  }
}

function emptyPage(total: number, modes: string[]): FeedPage {
  // Carries the real mode list: an empty *result* is not an empty store, and
  // hiding the picker here would make the same request offer different
  // filters depending on which read path served it.
  return { events: [], nextCursor: null, matched: 0, total, modes }
}

// Memory-store counterpart, so dev and tests exercise the same page shape
// (and the same ordering) without a redis server. The store is a Map in this
// process, so narrowing and ordering are plain scans — the point of the redis
// path is avoiding network round trips, which do not exist here.
function memoryFeedPage(
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
  limit: number,
): FeedPage {
  const m = memory()
  const q = filters.q?.trim()
  const tag = filters.tag?.trim()
  const modes = new Set<string>()
  const candidates: VenueEvent[] = []
  for (const raw of m.byUri.values()) {
    if (raw.mode) modes.add(raw.mode)
    const e = joinMemoryArtists(m, raw)
    if (q && !matchesQuery(e, q)) continue
    if (tag && tag !== 'all') {
      if (!e.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) continue
    }
    candidates.push(e)
  }
  const byUri = new Map(candidates.map((e) => [e.uri, e]))
  const keys: FeedKey[] = candidates.map((e) => ({
    t: startInstantMs(e.startsAt),
    uri: e.uri,
  }))
  const slice = sliceFeedKeys(keys, { cursor: opts.cursor, limit }, nowMs)
  const events = slice.keys.flatMap((k) => {
    const e = byUri.get(k.uri)
    return e ? [e] : []
  })
  const last = slice.keys.at(-1)
  return {
    events,
    nextCursor: slice.hasMore && last ? cursorOfFeedKey(last, nowMs) : null,
    matched: candidates.length,
    total: m.byUri.size,
    modes: [...modes].sort(),
  }
}

// Members inspected per chunk while backfilling. Scores are checked for the
// whole chunk in one ZMSCORE (numbers, no payloads) and only the members that
// still need one have their payload read, so a resumed run pays a cheap scan
// over what it already did rather than re-reading it.
const FEED_BACKFILL_CHUNK = 500

// Written into MODES_KEY by a completed walk that found no event carrying a
// mode, so "the set is empty" and "the set was never built" stay
// distinguishable. Without it, a store with no moded events looks
// indistinguishable from a lost key and re-walks on every cron run forever.
// Filtered out at read (see loadModes); it is not a lexicon value, so it can
// never collide with a real mode.
const MODES_BUILT_MARKER = '\u0000built'

// Backfill the feed-order index and the mode set for events indexed before
// they existed. Returns how many feed members were written, for the cron log.
//
// Convergence is the whole point: loadFeedPage declines every request until
// the feed index covers ORDER_KEY, and fetchEvents sources the mode picker
// from MODES_KEY on both read paths. If either can fail to finish, the feed
// stays on the scan path or the picker stays empty — silently, with the cron
// re-hauling the whole store every five minutes to no effect. Three things
// make it terminate:
//
//  - It is resumable. Each chunk's scores are checked first, so members
//    already indexed cost a number each and no payload. A run cut short by
//    the cron budget therefore makes progress on the next tick instead of
//    repeating its own prefix.
//  - A member of ORDER_KEY whose payload is missing can never be scored —
//    there is nothing to read a start time from — so it would hold the
//    cardinalities apart forever. Those are dead index entries (payload and
//    zset entries are written and removed in one MULTI, so the only way to
//    have one without the other is an interrupted removal) and every reader
//    already drops them, so pruning is both the repair and the termination.
//  - The mode set gets its own readiness probe rather than riding the feed
//    index's cardinality. It has to: once the feed index is whole this would
//    otherwise short-circuit, and a lost MODES_KEY would never be rebuilt —
//    not even by ingestion, because the rev-skip means an unchanged repo's
//    events are never re-upserted. The marker above is what keeps that probe
//    from re-walking a store that genuinely has no moded events.
export async function rebuildFeedIndex(): Promise<number> {
  const redis = await getClient()
  if (!redis) return 0
  const [feedCard, orderCard, modeCard] = await Promise.all([
    redis.zCard(FEED_KEY),
    redis.zCard(ORDER_KEY),
    redis.sCard(MODES_KEY),
  ])
  const needFeed = feedCard < orderCard
  const needModes = modeCard === 0 && orderCard > 0
  if (!needFeed && !needModes) return 0

  const uris = await redis.zRange(ORDER_KEY, 0, -1)
  let written = 0
  const orphans: string[] = []
  const modeNames = new Set<string>()
  for (let i = 0; i < uris.length; i += FEED_BACKFILL_CHUNK) {
    const chunk = uris.slice(i, i + FEED_BACKFILL_CHUNK)
    // Which members of this chunk still need a score. When only the mode set
    // is missing every payload has to be read anyway, since a mode is only
    // recoverable from the record.
    const scores = needFeed ? await redis.zmScore(FEED_KEY, chunk) : null
    const unscored = scores ? chunk.filter((_, j) => scores[j] === null) : []
    const toRead = needModes ? chunk : unscored
    if (!toRead.length) continue
    const needsScore = new Set(unscored)
    const values = await redis.mGet(toRead.map(eventKey))
    const adds: Array<{ score: number; value: string }> = []
    for (let j = 0; j < toRead.length; j++) {
      const uri = toRead[j]
      const ev = parseEvent(values[j])
      if (!ev) {
        // Only a member this run tried to score is known to be dead; one read
        // purely for its mode may simply have been removed concurrently.
        if (needsScore.has(uri)) orphans.push(uri)
        continue
      }
      if (needsScore.has(uri)) {
        adds.push({ score: feedScore(ev.startsAt), value: uri })
      }
      if (ev.mode) modeNames.add(ev.mode)
    }
    if (adds.length) {
      await redis.zAdd(FEED_KEY, adds)
      written += adds.length
    }
  }
  // One write for the whole walk: a partial mode set would satisfy the probe
  // above and stop the next run from finishing the job.
  if (needModes) {
    await redis.sAdd(
      MODES_KEY,
      modeNames.size ? [...modeNames] : [MODES_BUILT_MARKER],
    )
  } else if (modeNames.size) {
    await redis.sAdd(MODES_KEY, [...modeNames])
  }
  if (orphans.length) await removeIndexed(redis, orphans)
  return written
}

// Point lookup: the first URI with a stored event wins. Callers pass one
// candidate URI per ingested collection since the collection isn't recoverable
// from (did, rkey) alone.
export async function loadEventByUris(
  uris: string[],
): Promise<VenueEvent | null> {
  if (!uris.length) return null
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    for (const uri of uris) {
      const e = m.byUri.get(uri)
      if (e) return joinMemoryArtists(m, e)
    }
    return null
  }
  const values = await redis.mGet(uris.map(eventKey))
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed) {
      const [joined] = await joinArtists(redis, [parsed])
      // Point lookups feed the RSVP path, the only cid consumer, so the
      // recovered-cid sidecar is joined here and nowhere else. Inline cid
      // (from jetstream) wins; the sidecar only fills a backfill gap.
      if (!joined.cid) {
        const recovered = await redis.get(cidKey(joined.uri))
        if (recovered) return { ...joined, cid: recovered }
      }
      return joined
    }
  }
  return null
}

// Batch point lookup for the activity join and the For You feed: exactly the
// requested URIs (one MGET), artists joined, misses dropped — never the whole
// index. Deduped first, because callers union several candidate sets (activity
// entries, a bookmark's collection variants, …) that legitimately overlap, and
// a repeated key is a wasted slot in the MGET and a duplicate event out.
export async function loadEventsByUris(uris: string[]): Promise<VenueEvent[]> {
  const wanted = [...new Set(uris)]
  if (!wanted.length) return []
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    return wanted
      .map((u) => m.byUri.get(u))
      .filter((e): e is VenueEvent => Boolean(e))
      .map((e) => joinMemoryArtists(m, e))
  }
  const values = await redis.mGet(wanted.map(eventKey))
  const events = values
    .map(parseEvent)
    .filter((e): e is VenueEvent => e !== null)
  return joinArtists(redis, events)
}

export async function loadEventsByTag(tag: string): Promise<VenueEvent[]> {
  const t = tag.trim()
  if (!t) return []
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    const uris = m.tagIndex.get(t.toLowerCase())
    if (!uris) return []
    return [...uris]
      .map((u) => m.byUri.get(u))
      .filter((e): e is VenueEvent => Boolean(e))
      .map((e) => joinMemoryArtists(m, e))
  }
  const uris = await redis.sMembers(tagKey(t))
  if (!uris.length) return []
  const values = await redis.mGet(uris.map(eventKey))
  const out: VenueEvent[] = []
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed) out.push(parsed)
  }
  return joinArtists(redis, out)
}

// Query tokens truncated to the index's prefix length, deduped.
function indexTokens(q: string): string[] {
  return [...new Set(queryTokens(q).map((t) => t.slice(0, MAX_PREFIX)))]
}

// Memory-path scan shared by text search and facet candidates, with the same
// matchesQuery semantics as the redis paths so the two stores agree. cap
// bounds the result the way the redis paths bound their hauls.
function scanMemoryEvents(q: string, cap = Infinity): VenueEvent[] {
  const m = memory()
  const out: VenueEvent[] = []
  for (const e of m.byUri.values()) {
    // Join the extras sidecar before matching so artist names that only
    // exist in extras are searchable, same as any field on the event.
    const merged = joinMemoryArtists(m, e)
    if (q && !matchesQuery(merged, q)) continue
    out.push(merged)
    if (out.length >= cap) break
  }
  return out
}

// Load events for a set of candidate URIs from the prefix index. Query
// tokens longer than MAX_PREFIX were truncated for the index lookup, so
// candidates are re-verified against the untruncated query — but only when a
// token actually was truncated; otherwise the intersection is already exact.
async function hydrateIndexCandidates(
  redis: RedisClientType,
  uris: string[],
  q: string,
): Promise<VenueEvent[]> {
  if (!uris.length) return []
  const needsVerify = queryTokens(q).some((t) => t.length > MAX_PREFIX)
  const values = await redis.mGet(uris.map(eventKey))
  const out: VenueEvent[] = []
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed && (!needsVerify || matchesQuery(parsed, q))) out.push(parsed)
  }
  return joinArtists(redis, out)
}

// Events published by one repo, without hauling the full index out: the DID
// is the authority segment of every stored at:// URI, so the order zset's
// URIs (one round trip of strings, no payloads) can be narrowed by prefix
// before any event bodies are fetched. No separate did index to migrate or
// keep in sync.
export async function loadEventsByDid(did: string): Promise<VenueEvent[]> {
  return loadEventsByDids([did])
}

// Several repos at once, for callers that have a set of them — the For You
// feed's followed venues. The uri list is one read no matter how many DIDs
// are asked for, so following ten venues costs one scan of the order zset's
// strings instead of ten.
export async function loadEventsByDids(dids: string[]): Promise<VenueEvent[]> {
  const wanted = [...new Set(dids.map((d) => d.trim()).filter(Boolean))]
  if (!wanted.length) return []
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    const set = new Set(wanted)
    return [...m.byUri.values()]
      .filter((e) => set.has(e.did))
      .map((e) => joinMemoryArtists(m, e))
  }
  const prefixes = wanted.map((d) => `at://${d}/`)
  const uris = (await redis.zRange(ORDER_KEY, 0, -1)).filter((u) =>
    prefixes.some((p) => u.startsWith(p)),
  )
  if (!uris.length) return []
  const values = await redis.mGet(uris.map(eventKey))
  const out: VenueEvent[] = []
  for (const v of values) {
    const parsed = parseEvent(v)
    if (parsed) out.push(parsed)
  }
  return joinArtists(redis, out)
}

// Which of these repos have at least one indexed event — the follow gate's
// question, answered from the order zset's URI strings alone: no event
// bodies, no parses, no artists join, where loadEventsByDids would haul
// every event those publishers ever indexed just to be counted.
export async function didsWithEvents(dids: string[]): Promise<Set<string>> {
  const wanted = [...new Set(dids.map((d) => d.trim()).filter(Boolean))]
  const out = new Set<string>()
  if (!wanted.length) return out
  const redis = await getClient()
  if (!redis) {
    const set = new Set(wanted)
    for (const e of memory().byUri.values()) {
      if (set.has(e.did)) out.add(e.did)
    }
    return out
  }
  const prefixes = wanted.map((d) => [`at://${d}/`, d] as const)
  for (const uri of await redis.zRange(ORDER_KEY, 0, -1)) {
    const hit = prefixes.find(([p]) => uri.startsWith(p))
    if (hit) out.add(hit[1])
    if (out.size === wanted.length) break
  }
  return out
}

// Store-level candidate narrowing for text search. The redis path intersects
// token-prefix sets instead of hauling the whole index out per keystroke; the
// memory path scans with the same `matchesQuery` semantics, so results agree.
async function searchEventsByText(q: string): Promise<VenueEvent[]> {
  const redis = await getClient()
  if (!redis) return scanMemoryEvents(q)
  const tokens = indexTokens(q)
  if (!tokens.length) return loadAllEvents()
  const uris = await redis.sInter(tokens.map(textKey))
  if (!uris.length) {
    // Events written before the prefix index existed have no entries, so an
    // empty intersection falls back to a full scan. A truly empty result
    // stays empty either way, and the index self-heals as replay re-upserts.
    const all = await loadAllEvents()
    return all.filter((e) => matchesQuery(e, q))
  }
  return hydrateIndexCandidates(redis, uris, q)
}

// The browse set offered before the user types: upcoming events (soonest
// first — what the feed leads with), topped up with the most recent past
// events when fewer than cap are upcoming. The upcoming read is LIMIT-bounded
// server-side; the past read returns URIs only (strings, bounded by the
// store's MAX_INDEXED cap) before slicing.
async function browseCandidateUris(
  redis: RedisClientType,
  cap: number,
): Promise<string[]> {
  const nowMs = Date.now()
  const upcoming = await redis.zRangeByScore(ORDER_KEY, nowMs, '+inf', {
    LIMIT: { offset: 0, count: cap },
  })
  const need = cap - upcoming.length
  if (need <= 0) return upcoming
  const past = await redis.zRangeByScore(ORDER_KEY, '-inf', `(${nowMs}`)
  return [...upcoming, ...past.slice(-need)]
}

// Bounded candidate set for facet type-ahead lookups. With a query, the
// token-prefix index narrows first (the same VEN-828 index event search
// uses); without one, a bounded browse slice of the by-start zset serves as
// the sample. Every path caps the redis haul before hydrating, so one
// keystroke never pulls more than `cap` events — independent of whatever
// filters currently narrow the feed.
export async function facetCandidateEvents(
  q: string,
  cap: number,
): Promise<VenueEvent[]> {
  const query = q.trim()
  const redis = await getClient()
  if (!redis) return scanMemoryEvents(query, cap)
  const tokens = query ? indexTokens(query) : []
  if (!tokens.length) {
    // No usable tokens (empty box, punctuation-only input): serve the browse
    // slice instead of intersecting zero index sets.
    const uris = await browseCandidateUris(redis, cap)
    return hydrateIndexCandidates(redis, uris, '')
  }
  const uris = await redis.sInter(tokens.map(textKey))
  if (!uris.length) {
    // Pre-index events have no entries (see searchEventsByText). Unlike the
    // search path this self-heal stays bounded — a full-store haul per missed
    // keystroke is exactly what the cap exists to prevent — so only the
    // browse slice is scanned for matches.
    const recent = await hydrateIndexCandidates(
      redis,
      await browseCandidateUris(redis, cap),
      '',
    )
    return recent.filter((e) => matchesQuery(e, query))
  }
  // An unordered intersection larger than cap is sliced arbitrarily: the
  // options become a bounded sample rather than an exact census, which is
  // the documented trade for keeping type-ahead cost flat.
  return hydrateIndexCandidates(redis, uris.slice(0, cap), query)
}

export async function searchEvents(
  filters: EventFilters,
): Promise<VenueEvent[]> {
  const q = filters.q?.trim()
  if (q) return searchEventsByText(q)
  // 'all' is the pickers' clear-the-filter sentinel, which filterEvents and
  // narrowingKeys both ignore; taking it literally here would narrow to a tag
  // set nobody writes, so the two read paths would answer the same filters
  // differently. Not reachable over HTTP — cleanParam already maps 'all' to
  // undefined at both the route boundary and the server fn validator — so
  // this is agreement between the store's own entry points rather than a live
  // bug, which is exactly why it is worth stating: nothing downstream would
  // notice if it broke.
  const tag = filters.tag?.trim()
  if (tag && tag !== 'all') return loadEventsByTag(tag)
  return loadAllEvents()
}

export async function setMeta(field: string, value: string): Promise<void> {
  const redis = await getClient()
  if (!redis) {
    memory().meta[field] = value
    return
  }
  await redis.hSet(META_KEY, field, value)
}

export async function getMeta(field: string): Promise<string | null> {
  const redis = await getClient()
  if (!redis) {
    return memory().meta[field] ?? null
  }
  const v = await redis.hGet(META_KEY, field)
  return v ?? null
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
const INGEST_LEASE_KEY = `${KEY_PREFIX}:ingest-lease`

// 'acquired' — this caller owns the pipeline. 'held' — somebody else does, so
// stand down. 'error' — the store could not answer, which is NOT the same as
// held: treating a failed write (maxmemory, read-only replica, MISCONF) as a
// live lease would make the cron stand down silently and forever, hiding the
// outage behind a clean skip. Callers proceed on 'error' and let the pipeline
// surface the real failure.
export type LeaseOutcome = 'acquired' | 'held' | 'error'

export async function acquireIngestLease(ttlMs: number): Promise<LeaseOutcome> {
  const redis = await getClient()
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
  const redis = await getClient()
  if (!redis) return
  await redis.del(INGEST_LEASE_KEY).catch(() => undefined)
}

// Read-only probe for callers that must not *take* the lease: a page render
// has no business holding it (its function dies long before a pipeline ends),
// but it does need to know whether a pipeline is running before it writes.
export async function isIngestLeaseHeld(): Promise<boolean> {
  const redis = await getClient()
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
// be one variadic SADD, not one round trip per DID.
export async function addKnownRepos(dids: string[]): Promise<void> {
  const cleaned = [...new Set(dids.map((d) => d.trim()).filter(Boolean))]
  if (cleaned.length === 0) return
  const redis = await getClient()
  if (!redis) {
    for (const d of cleaned) memory().knownRepos.add(d)
    return
  }
  await redis.sAdd(REPOS_KEY, cleaned)
}

export async function getKnownRepos(): Promise<string[]> {
  const redis = await getClient()
  if (!redis) {
    return [...memory().knownRepos]
  }
  return redis.sMembers(REPOS_KEY)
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
  const redis = await getClient()
  if (!redis) {
    memory().repoSync.set(key, atMs)
    return
  }
  await redis.hSet(REPO_SYNC_KEY, key, String(atMs))
}

export async function getRepoSyncTimes(): Promise<Record<string, number>> {
  const redis = await getClient()
  if (!redis) {
    return Object.fromEntries(memory().repoSync)
  }
  const raw = await redis.hGetAll(REPO_SYNC_KEY)
  const out: Record<string, number> = {}
  for (const [repo, value] of Object.entries(raw)) {
    const ms = Number(value)
    if (Number.isFinite(ms)) out[repo] = ms
  }
  return out
}

// Cached resolution/sync state for a known repo (VEN-835): the PDS endpoint
// its DID resolved to (saves a PLC round trip per repo per sweep, re-checked
// after pdsAt ages past the TTL so a migrated repo can't pin to a retired
// host that still answers), and the repo rev of the last complete listRecords
// walk (lets the sweep skip the walk entirely when
// com.atproto.sync.getLatestCommit reports no change). Living in the same
// store as the event index means a flushed index also loses its revs, so a
// skip can never hide events the flush dropped; trimStore's capacity eviction
// clears the affected revs for the same reason.
//
// That covers the two ways *this code* drops indexed events. It does not
// cover redis dropping them on its own: under an `allkeys-lru`-style policy
// the cold per-event payload keys are evicted first while this hot hash
// survives, and a matching rev would then skip the walk that would re-ingest
// them — a gap with no self-heal. The deployment therefore has to keep the
// event index non-evicting (`noeviction`, the default on Vercel's managed
// redis); size it with REDIS_MAX_INDEXED and the ingest horizon, which trim
// enforces explicitly, rather than leaving it to eviction.
export type RepoState = {
  pds?: string
  // When the PDS endpoint was last resolved from the DID document (ms).
  pdsAt?: number
  rev?: string
  // The presence heal on the walk that stamped `rev` failed. The rev is still
  // stamped (a repo with a permanently unreadable presence record must not
  // re-walk its event history forever), so this is what tells the next
  // unchanged-skip to retry that one getRecord.
  presenceFailed?: true
}

function parseRepoState(raw: string | null | undefined): RepoState {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const state: RepoState = {}
    if (typeof parsed.pds === 'string' && parsed.pds) state.pds = parsed.pds
    if (typeof parsed.pdsAt === 'number' && Number.isFinite(parsed.pdsAt)) {
      state.pdsAt = parsed.pdsAt
    }
    if (typeof parsed.rev === 'string' && parsed.rev) state.rev = parsed.rev
    if (parsed.presenceFailed === true) state.presenceFailed = true
    return state
  } catch {
    return {}
  }
}

export async function getRepoState(did: string): Promise<RepoState> {
  const key = did.trim()
  if (!key) return {}
  const redis = await getClient()
  if (!redis) {
    return { ...(memory().repoState.get(key) ?? {}) }
  }
  return parseRepoState(await redis.hGet(REPO_STATE_KEY, key))
}

// Bulk read for the sweep: one HMGET for the whole batch instead of one HGET
// per repo on each worker's critical path. Scoped to the requested DIDs rather
// than HGETALL — the hash grows with network-wide discovery, and a sweep only
// ever needs its own batch. Unknown DIDs are simply absent from the result.
export async function getRepoStates(
  dids: string[],
): Promise<Record<string, RepoState>> {
  const keys = [...new Set(dids.map((d) => d.trim()).filter(Boolean))]
  if (!keys.length) return {}
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    const out: Record<string, RepoState> = {}
    for (const did of keys) {
      const state = m.repoState.get(did)
      if (state) out[did] = { ...state }
    }
    return out
  }
  const raw = await redis.hmGet(REPO_STATE_KEY, keys)
  const out: Record<string, RepoState> = {}
  for (let i = 0; i < keys.length; i++) {
    if (raw[i] != null) out[keys[i]] = parseRepoState(raw[i])
  }
  return out
}

export async function setRepoState(
  did: string,
  state: RepoState,
): Promise<void> {
  const key = did.trim()
  if (!key) return
  const redis = await getClient()
  if (!redis) {
    memory().repoState.set(key, { ...state })
    return
  }
  await redis.hSet(REPO_STATE_KEY, key, JSON.stringify(state))
}

// Public read mirror of a venue's self-declared presence record (VEN-833).
// The canonical copy lives in the venue's own repo (written at claim time);
// this hash is what public venue pages read, since nothing else in the app
// resolves arbitrary PDSes at request time. Value is the serialized record.
export async function setVenuePresence(
  did: string,
  json: string,
): Promise<void> {
  const key = did.trim()
  if (!key) return
  const redis = await getClient()
  if (!redis) {
    memory().venuePresence.set(key, json)
    return
  }
  await redis.hSet(VENUE_PRESENCE_KEY, key, json)
}

export async function getVenuePresence(did: string): Promise<string | null> {
  const key = did.trim()
  if (!key) return null
  const redis = await getClient()
  if (!redis) {
    return memory().venuePresence.get(key) ?? null
  }
  const v = await redis.hGet(VENUE_PRESENCE_KEY, key)
  return v ?? null
}

// Deleting the presence record from the venue's repo (any atproto client can)
// must un-claim the page here too — the firehose delete path calls this so a
// mirror entry is never immortal.
export async function deleteVenuePresence(did: string): Promise<void> {
  const key = did.trim()
  if (!key) return
  const redis = await getClient()
  if (!redis) {
    memory().venuePresence.delete(key)
    return
  }
  await redis.hDel(VENUE_PRESENCE_KEY, key)
}

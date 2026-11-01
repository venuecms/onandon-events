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
  pgFacetCandidateEvents,
  pgGetVenuePresence,
  pgLoadAllEvents,
  pgLoadEventByUris,
  pgLoadEventRecordsByUris,
  pgLoadEventUrisByDids,
  pgLoadEventsByTag,
  pgLoadEventsByUris,
  pgLoadFeedPage,
  pgLoadModes,
  pgLoadVenueEventsPage,
  pgSearchTextEvents,
} from '#/lib/db/reads'
import type { DbClient } from '#/lib/db/migrations'
import { effectiveRadiusKm, filterEvents, isExactlyIndexed } from './filter'
import { geoCellsOf, geoCoveringCells } from './geo'
import {
  DEFAULT_EVENT_COLLECTIONS,
  atUri,
  envNumber,
  eventCollections,
  eventTimeMs,
  ingestCutoffMs,
  mergeArtists,
  normalizeStoredEvent,
  parseAtUri,
  startInstantMs,
} from './parse'
import type { ExtrasTarget } from './parse'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  UNDATED_SCORE,
  clampLimit,
  cursorKeyOf,
  cursorOfFeedKey,
  decodeCursor,
  feedScore,
  feedScoreToT,
  orderFeedKeysAfter,
  sliceFeedKeys,
} from './page'
import {
  MAX_PREFIX,
  artistNames,
  eventPrefixes,
  matchesQuery,
  queryTokens,
} from './text'
import type { FeedCursor, FeedKey } from './page'
import type { ActivityEntry } from '#/lib/activity/types'
import type { RsvpStatus } from '#/lib/rsvp/types'
import type { EventArtist, EventFilters, VenueEvent } from './types'

const KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'venue:v1'
// A count cap deliberately above what the network publishes, so it acts as a
// backstop and the *ingest horizon* is what actually sizes the store. At 5000
// the cap was under the network's own event count — the relay lists 575
// publishing repos, and production sat pinned at exactly 5000 — so the
// capacity pass evicted on every sweep and some events could never be indexed
// at all. That is the "events just don't show up" report behind VEN-971, and
// it predates the outage.
//
// Affordable only because the text index no longer fans out description prose
// (see eventTokens): the per-event index cost fell ~17x, which is what buys
// the headroom for a cap this far above the data.
//
// Known gap: this is a count, not a byte budget, and per-event cost still
// varies with how many tags, locations and artists a record carries — a
// tag-heavy publisher can push memory up without ever approaching the cap. The
// 30-day horizon is the real bound in practice, and the honest fix is not a
// cleverer eviction policy but a store with no memory ceiling, which is why
// this keyspace is being replaced by Postgres.
const MAX_INDEXED = envNumber(process.env.REDIS_MAX_INDEXED, 20_000)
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
    byUri: new Map(),
    tagIndex: new Map(),
    extrasByTarget: new Map(),
    knownRepos: new Set(),
    repoSync: new Map(),
    repoState: new Map(),
    meta: {},
    venuePresence: new Map(),
    socialActivity: new Map(),
    rsvpRefs: new Map(),
    postRefs: new Map(),
  }
  g[MEMORY_SEAM_KEY] = created
  return created
}

async function getClient(): Promise<RedisClientType | null> {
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

// Postgres leg of the event keyspace's writes (VEN-972 stage 2): every
// *ingest* write below also lands in Postgres when DATABASE_URL is set, so
// the two stores ingest in lockstep until the cutover switches reads. No-op
// (one cached null check) when it is not, which is what lets this stage ship
// dark.
//
// Awaited, and errors deliberately propagate instead of being swallowed as
// "just the shadow store": the backfill stamps a repo's rev only after a walk
// whose upserts all succeeded, and the rev-skip then never re-walks an
// unchanged repo — so a swallowed Postgres failure inside a walk would become
// a *permanent* gap in the store that is about to take over reads. Failing
// the walk leaves the rev unstamped and the next sweep retries both stores.
// The legs run concurrently and neither is gated on the other, so the
// serving store still ingests during a Postgres outage; only the rev stamp
// (and that pipeline run's status) is held back. The cron's write-probe
// preflight deliberately bypasses the mirror (setServingMeta) for the same
// reason — a Postgres outage must not stand the redis pipeline down.
//
// Deliberately NOT mirrored, so divergence between the stores is exactly
// these and nothing else:
// - trimStore's capacity pass and its direct REPO_STATE_KEY rev clears:
//   bookkeeping for redis's memory ceiling; Postgres has none, evicts
//   nothing, so its revs stay true. (The trim's *age* pass is mirrored as of
//   stage 4 — pgTrimEvents, one DELETE on the shared horizon clock — and
//   between sweeps the read SQL imposes the same horizon.)
// - pgTrimEvents' orphan-sidecar age-out, in the other direction: pg-only,
//   because extras records carry no dates and redis has no pass that bounds
//   them. Stage-5 extras parity must expect redis-only orphans older than
//   the horizon — designed deletions, not mirror write losses.
// - migrateExtrasKeys' legacy NX-promotion: pre-VEN-847 redis state. The
//   production store was flushed 2026-10-30, so no legacy keys exist; the
//   stage-5 verification re-checks extras parity regardless.
// - Social activity, rsvp/post refs, the ingest lease, and auth sessions:
//   small, hot, cache-shaped — they stay in redis per the VEN-972 plan.
//
// Scheduling and redis-index bookkeeping meta fields (freshness/discovery
// stamps, the text-index and facet-index markers, one-time migration stamps)
// are NOT mirrored: they describe the state of redis's own machinery, not of
// the data, and a mirrored write would couple that machinery to Postgres
// availability — a pg outage must not collapse the discovery cadence, strand
// a rebuild pass half-done behind a marker its serving leg already wrote, or
// re-run a completed one-time migration every tick. They go through
// setServingMeta; only the ingest cursor stamps (lastReplayEnd and friends,
// written by the replay's record callback) are mirrored meta.
async function pgMirror(write: (db: DbClient) => Promise<void>): Promise<void> {
  const db = await getDb()
  if (db) await write(db)
}

// Mirror leg for the one writer whose Postgres copy is re-asserted wholesale
// on a schedule: known-repo registration. Discovery re-registers the full
// relay listing every interval and the sweep's own state writes re-create
// rows, so a logged failure here heals by construction — while a propagated
// one would block the discovery stamp and collapse the relay walk into every
// tick for the length of a Postgres outage. Everything else keeps the
// propagating pgMirror: for ingest writers the protection is the unstamped
// rev, and swallowing would convert outages into permanent gaps (a swallowed
// presence failure, for instance, would be stamped as synced and the
// rev-skip would never retry it).
function pgMirrorLogged(write: (db: DbClient) => Promise<void>): Promise<void> {
  return pgMirror(write).catch((err: unknown) => {
    console.error('[db] best-effort mirror write failed', err)
  })
}

// Every mirrored writer runs its serving leg and its Postgres leg through
// here: concurrently (the mirror costs max() instead of + on the ingest
// critical path), with neither write gated on the other succeeding, and a
// failure in either propagating to the caller (unless the mirror side is
// pgMirrorLogged). Both sides are thunks so no promise exists before this
// function owns it — a mirror started at a call site and then abandoned by
// an early return would be an unhandled rejection.
//
// allSettled rather than Promise.all: all() rejects the moment one leg does,
// handing control back while the other leg is still in flight — so a caller
// that catches the failure and reads the store (or a sweep leg like the trim,
// whose caller records failed.trim and moves on to rebuildFeedIndex) could
// observe or interleave with a serving write that has not finished. Settling
// both legs first keeps the failure semantics identical and the return a
// fence. The serving leg's error wins when both fail — it is the store
// answering reads today — but the mirror's is logged rather than dropped:
// in a dual outage (redis at maxmemory while pg is also down, the shape
// that motivates this code) the sweep report carries only the thrown
// reason, and a Postgres breakage invisible for the length of a redis
// outage widens exactly the gap stage-5 verification has to reconcile.
async function dualWrite(
  serving: () => Promise<void>,
  mirror: () => Promise<void>,
): Promise<void> {
  const [s, m] = await Promise.allSettled([serving(), mirror()])
  if (s.status === 'rejected') {
    if (m.status === 'rejected') {
      console.error('[db] mirror write failed alongside serving leg', m.reason)
    }
    throw s.reason
  }
  if (m.status === 'rejected') throw m.reason
}

// The event keyspace's read seam (VEN-972 stage 3). Writes have landed in
// both stores since stage 2 (dualWrite); reads serve from Postgres whenever
// a database is configured — DATABASE_URL in every deployed environment, the
// seam under tests. No flag and no fallback: a pg failure propagates instead
// of quietly serving the redis leg, so an outage reads as an outage rather
// than as stale-or-missing events. The redis/memory twin answers only when
// no database exists at all (bare local dev, legacy tests) and goes away
// with the rest of the redis event keyspace at stage 5.
// The serving horizon every pg read imposes (see horizonClause in
// db/reads.ts): the same cutoff trimStore evicts both stores by (the redis
// passes and pgTrimEvents share it), taken at call time exactly as the trim
// takes it — the deletes only run at the sweep's cadence, so between sweeps
// the reads are what keep aged rows out of answers.
function servingCutoffMs(): number {
  return ingestCutoffMs(Date.now())
}

async function pgRead<T>(
  read: (db: DbClient) => Promise<T>,
  noDb: () => Promise<T>,
): Promise<T> {
  const db = await getDb()
  if (db) return read(db)
  return noDb()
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
// Sidecar keys for a list of event URIs, positionally aligned with them, for
// a caller that holds URIs but not yet the parsed records — so it can fetch
// payloads and sidecars in one round trip instead of one after the other. An
// unparseable URI reads the bare prefix, a key nothing ever writes, which
// comes back null and so joins as "no sidecar".
function extrasKeysOfUris(uris: string[]): string[] {
  return uris.map((u) => {
    const id = extrasIdOfUri(u)
    return id ? EXTRAS_PREFIX + id : EXTRAS_PREFIX
  })
}
function cidKey(uri: string) {
  return `${KEY_PREFIX}:cid:${uri}`
}
const TEXT_PREFIX = `${KEY_PREFIX}:text:`
function textKey(prefix: string) {
  return TEXT_PREFIX + prefix
}
// Bumped whenever eventPrefixes changes *which* members it writes, so the
// migration in trimStore can clear entries written under the old definition.
// Version 2 dropped description prose from the fan-out (VEN-971).
//
// Forward-only: reverting the narrowing does not un-stamp this, so a revert
// would widen eventPrefixes while the index still holds only the narrow
// entries — and because `matchesQuery` reads the same function, searches would
// then match tokens the index cannot offer. A revert has to bump this to '3'
// (any new value) so the migration re-runs.
const TEXT_INDEX_VERSION = '2'
// Two stamps, deliberately. `TEXT_CLEARED_META` records that the orphaned
// entries of the previous definition have been unlinked (a delete-only pass,
// in trimStore); `TEXT_INDEX_META` records that the index has been rebuilt
// under the current definition (a write pass, in rebuildFeedIndex). Gating
// both on one stamp would make them fight: whichever ran second would undo the
// other every sweep.
const TEXT_INDEX_META = 'textIndexVersion'
const TEXT_CLEARED_META = 'textIndexCleared'
// The three facet indexes a narrowed feed page intersects alongside the text
// and tag sets, so mode/artist/geo pages are sliced out of redis instead of
// read out of it. Each is the same shape as a tag set — key per value,
// members are uris — and each is maintained at write time and backfilled by
// rebuildFeedIndex (see FACET_INDEX_META).
function modeKey(mode: string) {
  return `${KEY_PREFIX}:mode:${mode.toLowerCase()}`
}
function artistKey(name: string) {
  return `${KEY_PREFIX}:artist:${name.toLowerCase()}`
}
function geoCellKey(cell: string) {
  return `${KEY_PREFIX}:geo:${cell}`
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
// Whether the facet indexes (mode, artist, geo cells) cover the whole store,
// recorded as a meta field by the walk that backfilled them.
//
// A marker rather than a cardinality probe, and that distinction is the whole
// safety argument: ordinary ingestion writes into these sets too, so "the
// mode sets are non-empty" would read as ready the moment one new event
// landed — while every event stored before this index existed was still
// missing from them. A page narrowed through a half-filled set does not
// degrade, it silently omits events, with no cardinality to compare against
// and no self-heal. Only a completed walk writes this field, so a store that
// has not been walked narrows nothing and pays the streaming filter instead.
//
// Versioned for the same reason FEED_KEY is: any change to what goes into
// these sets bumps it, so the walk reruns rather than a reader trusting
// entries written under the old rule. An evicted field also reads as
// not-ready, which is the safe direction — the next cron run rebuilds.
const FACET_INDEX_META = 'facet-index'
const FACET_INDEX_VERSION = 'v1'
// The event-derived activity log (added/updated/cancelled news) was
// removed in VEN-869 — the feed shows what people are doing, never
// event-record housekeeping. Nothing writes or reads this key anymore;
// trimStore reclaims the stranded zset once, gated on a meta field plus a
// process memo (the migrateExtrasKeys pattern), so the cleanup retires
// itself instead of running every sweep forever.
const LEGACY_EVENT_ACTIVITY_KEY = `${KEY_PREFIX}:activity`
const LEGACY_ACTIVITY_CLEANED_META = 'eventActivityRemoved'
let legacyActivityCleanedMemo = false
// People-activity (RSVPs, posts), capacity-capped at MAX_ACTIVITY.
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
    // Array normalization shared with the pg reader (rowEvent) — one rule
    // for what counts as a servable stored payload.
    return normalizeStoredEvent(JSON.parse(raw) as VenueEvent)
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

// The facet-index keys an event's *payload* puts it in, read by exactly the
// rules the filters match on: mode straight off the record, geo cells for
// every location carrying coordinates (see geo.ts), and the record's own
// artists.
//
// The sidecar's artists are the other half of the artist index and belong to
// upsertExtras — artists only ever reach the store through that record, so
// this covers locally-authored events and nothing else. The two halves make
// the index the *union* of record and sidecar artists, which is a superset of
// the merged set a reader sees (mergeArtists lets a non-empty sidecar win),
// hence a narrowing aid rather than an exact answer. See isExactlyIndexed.
//
// Both writers read the other half before removing anything, which is what
// keeps the union whole no matter which commit lands first: upsertEvents
// folds the stored sidecar's credits into its additions, and upsertExtras
// reads the record so a dropped sidecar credit cannot un-index an event the
// record still carries.
function facetEntries(e: VenueEvent): string[] {
  const out: string[] = []
  if (e.mode) out.push(modeKey(e.mode))
  for (const name of artistNames(e.artists)) out.push(artistKey(name))
  for (const cell of geoCellsOf(e.locations)) out.push(geoCellKey(cell))
  return out
}

// Every facet-index membership an event has, across both writers — what a
// removal has to undo.
function facetRemovals(
  event: VenueEvent | null,
  extras: EventArtist[] | null,
): string[] {
  const out = event ? facetEntries(event) : []
  for (const name of artistNames(extras)) out.push(artistKey(name))
  return out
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

// Mirror of the redis removal paths: an event leaving the store takes its
// activity members with it, found by scanning the bounded social log (the
// actors can't be enumerated) — so the log never pages over permanently
// unjoinable entries.
function removeActivityMemory(m: MemoryStore, uri: string): void {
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
// Per-key aggregation below collapses the *shared* index keys (tags, short
// title prefixes) into one command each, so with descriptions out of the
// prefix fan-out (see eventTokens) the per-event command count is now in the
// tens rather than the hundreds. Still deliberately modest: the point is a
// bounded MULTI, not the largest one redis will take.
const UPSERT_CHUNK = 50

// The same bound for the removal side, which has no caller that pre-chunks:
// the trim's age and capacity passes both hand it whatever the sweep turned
// up.
const REMOVE_CHUNK = 50

// Distinct prefix keys per MULTI in the text index's one-time rebuild. Keyed
// on commands rather than events because that walk's chunk is 500 events wide
// (it is shared with the feed/facet legs) and each event contributes tens of
// prefixes.
const TEXT_REBUILD_KEYS = 200

export async function upsertEvents(events: VenueEvent[]): Promise<void> {
  if (!events.length) return
  // Dedupe within the batch (last write wins) so the tag/text diff for each
  // URI runs once against the pre-batch payload, not a half-applied one.
  const byUri = new Map<string, VenueEvent>()
  for (const event of events) {
    byUri.set(event.uri, { ...event, tags: normalizeTags(event.tags) })
  }
  const batch = [...byUri.values()]

  const redis = await getClient()
  // The serving leg and the Postgres mirror are independent stores fed the
  // same batch; Promise.all runs them concurrently (the mirror costs max()
  // instead of + on the ingest critical path) while still propagating either
  // failure — and neither write is gated on the other succeeding.
  const serving = async () => {
    if (!redis) {
      const m = memory()
      for (const stored of batch) {
        upsertEventMemory(m, stored)
      }
      return
    }
    await upsertEventsRedis(redis, batch)
  }
  await dualWrite(serving, () => pgMirror((db) => pgUpsertEvents(db, batch)))
}

async function upsertEventsRedis(
  redis: RedisClientType,
  batch: VenueEvent[],
): Promise<void> {
  for (let start = 0; start < batch.length; start += UPSERT_CHUNK) {
    const chunk = batch.slice(start, start + UPSERT_CHUNK)
    // The sidecars ride alongside the previous payloads because the artist
    // index is the union of record and sidecar credits, and the sidecar is
    // the only place artists actually come from. Reading it here is what
    // makes the two commits order-independent: jetstream applies an event
    // and its extras concurrently (see runSocket), so the sidecar may
    // already be stored when the event lands, and nothing would index it
    // afterwards — upsertExtras only indexes events it can already see, and
    // the backfill rev-skips a repo that has not published since.
    const [existingRaw, extrasRaw] = await Promise.all([
      redis.mGet(chunk.map((e) => eventKey(e.uri))),
      redis.mGet(chunk.map((e) => extrasKey(e.did, e.rkey))),
    ])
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
      // Keep the text prefix index in sync by diffing the *removals* against
      // the previous payload, so renamed events don't keep matching their old
      // tokens. Additions are re-asserted, like the tag and facet sets: the
      // one-time narrowing migration clears the whole prefix index, and a
      // diff-only addition writes nothing when the re-ingested record is
      // byte-identical to the stored one — so the index would stay cleared
      // for every event that never changes again. Re-asserting is what makes
      // the forced re-walk in migrateTextIndex actually rebuild it, and it
      // costs no extra command (members are aggregated per key below).
      const prev = existing ? eventPrefixes(existing) : new Set<string>()
      const next = eventPrefixes(stored)
      for (const p of prev) {
        if (!next.has(p)) push(removals, textKey(p), stored.uri)
      }
      for (const p of next) push(additions, textKey(p), stored.uri)
      // Facet sets (mode, artist, geo cell), diffed the way the tag sets are
      // and re-asserted for the same reason: a narrowed feed page has no
      // full-scan self-heal behind it (unlike searchEventsByText), so a set
      // key lost to eviction that a re-upsert declined to repair would leave
      // that facet's pages permanently short an event. Re-asserting costs no
      // extra command — members are aggregated per key below.
      const prevFacets = existing ? facetEntries(existing) : []
      const nextFacets = new Set(facetEntries(stored))
      // The sidecar's half of the union, folded into `next` rather than
      // diffed: it belongs to the event whatever the record says, so it is
      // always re-asserted and never removed — which is also what stops a
      // record that drops a credit from un-indexing one the sidecar keeps.
      for (const name of artistNames(parseArtists(extrasRaw[i]))) {
        nextFacets.add(artistKey(name))
      }
      for (const k of prevFacets) {
        if (!nextFacets.has(k)) push(removals, k, stored.uri)
      }
      for (const k of nextFacets) push(additions, k, stored.uri)
      pipe.set(eventKey(stored.uri), JSON.stringify(stored))
      zAdds.push({ score: orderScore(stored), value: stored.uri })
      feedAdds.push({ score: feedScore(stored.startsAt), value: stored.uri })
      if (stored.mode) modeNames.add(stored.mode)
    }
    // Removals before additions: a member in both (impossible per event, but
    // cheap to guarantee) must end present.
    for (const [key, members] of removals) pipe.sRem(key, members)
    for (const [key, members] of additions) pipe.sAdd(key, members)
    if (zAdds.length) pipe.zAdd(ORDER_KEY, zAdds)
    if (feedAdds.length) pipe.zAdd(FEED_KEY, feedAdds)
    if (modeNames.size) pipe.sAdd(MODES_KEY, [...modeNames])
    if (tagNames.size) pipe.sAdd(TAG_SET_KEY, [...tagNames])
    await pipe.exec()
  }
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
  const redis = await getClient()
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

// Social members stranded by an RSVP write racing their event's removal in
// one replay sweep (the two paths are not mutually ordered) are invisible
// to readers — joinActivity drops them — but occupy capacity. One sweep per
// trim bounds their lifetime to the cron interval.
// One-shot reclaim of the legacy event-news zset (see
// LEGACY_EVENT_ACTIVITY_KEY): DEL once, stamp the meta field, and never
// touch it again — steady-state sweeps pay one getMeta per fresh process.
async function cleanupLegacyActivity(redis: RedisClientType): Promise<void> {
  if (legacyActivityCleanedMemo) return
  if (!(await getMeta(LEGACY_ACTIVITY_CLEANED_META))) {
    await redis.del(LEGACY_EVENT_ACTIVITY_KEY)
    // The stamp is a write a store at maxmemory refuses, and this runs near
    // the front of trimStore (behind only migrateTextIndex) — letting it throw
    // would abort the trim before its later delete passes. The DEL (the actual
    // reclaim) is idempotent and already landed, so a failed stamp just
    // retries on a later sweep; the memo stays unset so this process does
    // retry.
    try {
      await setServingMeta(LEGACY_ACTIVITY_CLEANED_META, '1')
    } catch {
      return
    }
  }
  legacyActivityCleanedMemo = true
}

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
    pushSocialActivityMemory(m, entry)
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

// The indexed events a sidecar's artists apply to, each with the artist
// names its own record asserts.
//
// The sidecar is keyed by (did, rkey) and shared across every configured
// collection (see siblingUris), while the artist index is keyed by event
// URI — so this is the join the index writes have to make, and the reason
// they cost a read the plain sidecar write did not. Unindexed twins are
// skipped: a set entry for an event that is not in the store would be an
// orphan the feed index drops anyway.
async function indexedExtrasTargets(
  redis: RedisClientType,
  target: ExtrasTarget,
): Promise<Array<{ uri: string; own: Set<string> }>> {
  const uris = eventCollections().map((c) => atUri(target.did, c, target.rkey))
  const values = await redis.mGet(uris.map(eventKey))
  const out: Array<{ uri: string; own: Set<string> }> = []
  for (let i = 0; i < uris.length; i++) {
    const ev = parseEvent(values[i])
    if (ev) out.push({ uri: uris[i], own: new Set(artistNames(ev.artists)) })
  }
  return out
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
  const serving = async () => {
    if (!redis) {
      memory().extrasByTarget.set(extrasId(target.did, target.rkey), artists)
      return
    }
    await upsertExtrasRedis(redis, target, artists)
  }
  await dualWrite(serving, () =>
    pgMirror((db) => pgUpsertExtras(db, target, artists)),
  )
}

async function upsertExtrasRedis(
  redis: RedisClientType,
  target: ExtrasTarget,
  artists: EventArtist[],
): Promise<void> {
  // Read the sidecar before replacing it, so a re-credited event leaves the
  // artist sets it no longer belongs to. This writer owns the artist index
  // for every atproto event — the calendar lexicon carries no artists, so the
  // sidecar is the only place they come from (facetEntries covers the
  // locally-authored remainder).
  const [prevRaw, targets] = await Promise.all([
    redis.get(extrasKey(target.did, target.rkey)),
    indexedExtrasTargets(redis, target),
  ])
  const prev = artistNames(parseArtists(prevRaw))
  const next = new Set(artistNames(artists))
  const pipe = redis.multi()
  for (const { uri, own } of targets) {
    // Only the credits the record does not also carry are this sidecar's to
    // remove — the artist set is the union of both halves (see facetEntries).
    for (const name of prev) {
      if (!next.has(name) && !own.has(name)) pipe.sRem(artistKey(name), uri)
    }
    // Re-asserted rather than diffed, like the tag and facet sets in
    // upsertEvents: an evicted artist set has no reader-side self-heal.
    for (const name of next) pipe.sAdd(artistKey(name), uri)
  }
  pipe.set(extrasKey(target.did, target.rkey), JSON.stringify(artists))
  await pipe.exec()
}

export async function deleteExtras(target: ExtrasTarget): Promise<void> {
  const redis = await getClient()
  const serving = async () => {
    if (!redis) {
      memory().extrasByTarget.delete(extrasId(target.did, target.rkey))
      return
    }
    await deleteExtrasRedis(redis, target)
  }
  await dualWrite(serving, () => pgMirror((db) => pgDeleteExtras(db, target)))
}

async function deleteExtrasRedis(
  redis: RedisClientType,
  target: ExtrasTarget,
): Promise<void> {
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
  // Same union rule as upsertExtras: only the credits the record does not
  // also carry are this sidecar's to remove.
  const [prevRaw, targets] = await Promise.all([
    redis.get(extrasKey(target.did, target.rkey)),
    indexedExtrasTargets(redis, target),
  ])
  const prev = artistNames(parseArtists(prevRaw))
  const pipe = redis.multi()
  for (const { uri, own } of targets) {
    for (const name of prev) {
      if (!own.has(name)) pipe.sRem(artistKey(name), uri)
    }
  }
  // The legacy copies go with the real key: both are this sidecar's, and the
  // artist removals above already account for everything it credited.
  pipe.del(keys)
  await pipe.exec()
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
  // Sidecars that only just arrived at the keys the facet walk reads: a walk
  // that already ran saw nothing at them and wrote no artist credits, yet
  // marked itself complete. Clearing the marker sends the next rebuild back
  // over the store now that the artists are findable. Nothing else heals
  // this — the rewrite above writes payloads with a raw SET rather than
  // through upsertExtras, and the backfill rev-skips a repo that has not
  // published since. Gated on `moved` so the steady-state run (and the first
  // run on a store with no legacy keys) leaves a good marker alone.
  if (moved) await redis.hDel(META_KEY, FACET_INDEX_META)
  await setServingMeta(EXTRAS_MIGRATED_META, '1')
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
  const serving = async () => {
    if (!redis) {
      const m = memory()
      const existing = m.byUri.get(uri)
      if (existing && !existing.cid) m.byUri.set(uri, { ...existing, cid })
    } else if (await redis.exists(eventKey(uri))) {
      // Existence probe only bounds orphan keys (a concurrent delete can
      // still strand one, which deleteEvent/removeIndexed clean up);
      // correctness does not depend on it because the event key itself is
      // never written.
      await redis.set(cidKey(uri), cid)
    }
  }
  await dualWrite(serving, () => pgMirror((db) => pgSetEventCid(db, uri, cid)))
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
  const serving = async () => {
    if (!redis) {
      deleteEventMemory(uri)
      return
    }
    await deleteEventRedis(redis, uri)
  }
  await dualWrite(serving, () => pgMirror((db) => pgDeleteEvent(db, uri)))
}

function deleteEventMemory(uri: string): void {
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
}

async function deleteEventRedis(
  redis: RedisClientType,
  uri: string,
): Promise<void> {
  // Social members carry an actor and can't be enumerated like the event
  // kinds; one read of the capacity-bounded social log finds them. The
  // sidecar is read, not just deleted: its artists are index memberships
  // that only it knows about (see facetRemovals).
  const siblings = siblingUris(uri)
  const eid = extrasIdOfUri(uri)
  const [existingRaw, extrasRaw, socialMembers, siblingRaws] =
    await Promise.all([
      redis.get(eventKey(uri)),
      eid ? redis.get(EXTRAS_PREFIX + eid) : Promise.resolve(null),
      redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
      siblings.length
        ? redis.mGet(siblings.map(eventKey))
        : Promise.resolve([]),
    ])
  const existing = parseEvent(existingRaw)
  const socialDrops = membersForUris(socialMembers, new Set([uri]))
  const pipe = redis.multi()
  pipe.del(eventKey(uri))
  if (eid && !siblingRaws.some(Boolean)) pipe.del(extrasKeyOfId(eid))
  pipe.del(cidKey(uri))
  pipe.zRem(ORDER_KEY, uri)
  pipe.zRem(FEED_KEY, uri)
  if (socialDrops.length) pipe.zRem(SOCIAL_ACTIVITY_KEY, socialDrops)
  if (existing) {
    for (const t of existing.tags) pipe.sRem(tagKey(t), uri)
    for (const p of eventPrefixes(existing)) pipe.sRem(textKey(p), uri)
  }
  for (const k of facetRemovals(existing, parseArtists(extrasRaw))) {
    pipe.sRem(k, uri)
  }
  await pipe.exec()
}

// Bound the store two ways: by age — events whose time has fallen behind the
// ingest horizon are evicted, which is what turns "max ~1 month" from an
// ingest-only filter into a store invariant (indexed events age out, and a
// stale copy left behind by a gated-out update eventually leaves too) — and
// by count, as a capacity backstop against a flood of in-horizon records.
//
// Mirrored like the writers (VEN-972 stage 4): the Postgres leg is
// pgTrimEvents, one DELETE on the same cutoff — both stores age events out
// on one clock reading. A pg failure propagates (the sweep reports
// failed.trim and the next sweep's fresh cutoff retries an idempotent
// DELETE), and the legs are not gated on each other, so the redis trim — the
// one leg that can free a store wedged at maxmemory — still runs to
// completion during a Postgres outage.
export async function trimStore(nowMs: number = Date.now()): Promise<void> {
  await dualWrite(
    () => trimServingStore(nowMs),
    () => pgMirror((db) => pgTrimEvents(db, ingestCutoffMs(nowMs))),
  )
}

// Takes only the clock reading and derives the cutoff itself (ingestCutoffMs
// is pure given the env): the age pass evicts on cutoffMs while the capacity
// pass splits past from future victims on nowMs, and accepting both as
// parameters would leave "cutoff was computed from this now" as an unstated
// invariant a future caller could silently break — evicting next week's
// events while keeping ones already behind the horizon.
async function trimServingStore(nowMs: number): Promise<void> {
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
    // Same victim policy as capacityVictims: past events first, then the
    // furthest-future tail, so the soonest events are the last to go. Taking
    // the sorted tail outright (as this did) is the opposite order — it keeps
    // 2027 and evicts next week.
    const over = Math.max(arr.length - MAX_INDEXED, 0)
    // Reversed into ascending order, so the *oldest* past event is the first
    // victim — matching the redis pass, which slices an ascending zset range.
    const past = arr.filter((e) => orderScore(e) < nowMs).reverse()
    const overflow = past.slice(0, over)
    if (overflow.length < over) {
      const future = arr.filter((e) => orderScore(e) >= nowMs)
      // `arr` is descending, so its head is the furthest future.
      overflow.push(...future.slice(0, over - overflow.length))
    }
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
  // Write failures inside the trim are deferred to the end, not thrown in
  // place: under maxmemory every deny-oom command fails, and the trim is the
  // one pipeline leg that can free memory (deletes stay allowed) — so every
  // delete pass must get its turn before the first failure fails the sweep.
  let deferred: unknown
  // Ahead of every other leg: it is delete-only and frees more than the rest
  // of the trim combined, so a store at maxmemory gets its headroom back
  // before any pass that needs a write to succeed. Deferred like the rest
  // rather than thrown in place — going first must not mean its failure
  // cancels every pass behind it, which is the whole point of the ordering.
  try {
    const migrateErr = await migrateTextIndex(redis)
    deferred ??= migrateErr
  } catch (err) {
    deferred ??= err
  }
  await cleanupLegacyActivity(redis)
  await redis.zRemRangeByScore(SOCIAL_ACTIVITY_KEY, '-inf', `(${cutoffMs}`)
  await pruneUnjoinableSocial(redis)
  const aged = await redis.zRangeByScore(ORDER_KEY, '-inf', `(${cutoffMs}`)
  // Rescore survivors whose ZADD was refused keep their stale (pre-cutoff)
  // scores, which sort them into the capacity pass's lowest-score slice —
  // the eviction below must spare them, or a refused rescore turns live,
  // in-horizon events into deletions. Under-evicting by their count is the
  // safe side: the next healthy trim re-scores them into place.
  const sparedStale = new Set<string>()
  if (aged.length) {
    const values = await redis.mGet(aged.map(eventKey))
    const drop: string[] = []
    const survivors: string[] = []
    const rescore = redis.multi()
    for (let i = 0; i < aged.length; i++) {
      const ev = parseEvent(values[i])
      const t = ev ? eventTimeMs(ev) : null
      if (t !== null && t >= cutoffMs) {
        rescore.zAdd(ORDER_KEY, { score: t, value: aged[i] })
        survivors.push(aged[i])
      } else {
        drop.push(aged[i])
      }
    }
    // Deletes land before the rescore, not after: the rescore is a write
    // (ZADD), and a redis at maxmemory rejects writes while still accepting
    // deletes. The trim is the pipeline's only memory-freeing leg, so gating
    // its deletes behind a write the OOM store refuses would make the one
    // mechanism that can heal an OOM store fail precisely when it is needed.
    // The two sets are disjoint (a member is either rescored or dropped), so
    // the order carries no semantic weight. The rescore failure is deferred,
    // not thrown: the capacity pass below is the trim's biggest
    // memory-freeing leg and must still run; the failure still fails the
    // trim (reported and retried) once every delete pass has had its turn.
    await removeIndexed(redis, drop)
    if (survivors.length > 0) {
      try {
        await rescore.exec()
      } catch (err) {
        deferred ??= err
        for (const member of survivors) sparedStale.add(member)
      }
    }
  }
  // Capacity pass: the configured event-count budget.
  //
  // Accepted cost: a store held permanently over MAX_INDEXED invalidates the
  // same repos on every trim, so those repos re-walk every sweep — the
  // rev-skip stops paying off for exactly the repos it was meant to spare.
  // Correctness wins over the saved walk: the alternative keeps a rev that
  // claims coverage of events no longer indexed, which is invisible and
  // permanent. Aged-out events need none of this — they are behind the ingest
  // horizon, so a re-walk would skip them anyway.
  const size = await redis.zCard(ORDER_KEY)
  if (size > MAX_INDEXED) {
    const victims = await capacityVictims(
      redis,
      size - MAX_INDEXED,
      nowMs,
      sparedStale,
    )
    // Called on its own line, never inlined into the `??=` below: the right
    // side of `??=` is not evaluated once `deferred` is set, so inlining would
    // skip the eviction entirely whenever the age pass had already deferred a
    // refused rescore — exactly the co-occurring state (a full store refusing
    // writes) where the trim's largest memory-freeing leg has to run.
    const err = await evictIndexed(redis, victims)
    deferred ??= err
  }
  if (deferred !== undefined) throw deferred
}

// Clear every text-index key written under a superseded eventPrefixes
// definition (VEN-971).
//
// Narrowing that function orphans the members it no longer produces: both the
// write diff and removeIndexed recompute the "previous" set from the *current*
// code, so an entry written under the old definition appears in neither and
// nothing would ever delete it. Those orphans are also the bulk of what filled
// production to `maxmemory`, which makes this the one pass that can hand a
// wedged store its memory back.
//
// Deletes only, and sequenced ahead of every write in trimStore: UNLINK is a
// command class a redis at maxmemory still accepts, so this is the pass that
// hands a wedged store its memory back. Idempotent, so repeating it is safe —
// a second run just scans an already-empty prefix, as does the double call
// from forceReplay's write probe. The stamp is best-effort for the same reason
// as the legacy-activity stamp: this runs ahead of the trim's other delete
// passes, so letting a refused write throw would abort the very legs that free
// memory.
//
// Clearing only. Refilling the index under the new definition is
// rebuildFeedIndex's job, gated on its own stamp — hence TEXT_CLEARED_META
// separate from TEXT_INDEX_META, which readers gate on so a half-refilled
// index is never consulted.
//
// An earlier version instead dropped REPO_STATE_KEY/REPO_SYNC_KEY to force a
// network re-walk, on the theory that re-ingestion would rewrite the entries.
// That was both more expensive (a PLC re-resolve per repo, ~575 of them) and
// incomplete: an event whose repo can no longer be walked — dead PDS,
// unresolvable DID — but whose start time is still in the future never ages
// out and would never be re-indexed, staying on the feed while silently absent
// from search. An in-place walk of the index reaches those too.
async function migrateTextIndex(
  redis: RedisClientType,
): Promise<unknown | undefined> {
  const stored = await redis.hGet(META_KEY, TEXT_CLEARED_META)
  if (stored === TEXT_INDEX_VERSION) return undefined
  let cursor = '0'
  do {
    const page = await redis.scan(cursor, {
      MATCH: `${TEXT_PREFIX}*`,
      COUNT: 500,
    })
    cursor = String(page.cursor)
    if (page.keys.length) await redis.unlink(page.keys)
  } while (cursor !== '0')
  try {
    await setServingMeta(TEXT_CLEARED_META, TEXT_INDEX_VERSION)
  } catch (err) {
    // Returned rather than swallowed, so the sweep reports `failed.trim`. The
    // clear has already landed and the refill leg waits on this stamp, so a
    // stamp that keeps failing leaves the index empty and re-cleared every
    // sweep — search degraded to full scans indefinitely. That must not look
    // like a healthy trim. Not thrown here: the delete passes behind this one
    // still have to run (see trimStore).
    return err
  }
  return undefined
}

// Whether the prefix index has been refilled under the current definition, so
// a token's set can be trusted to hold every event that matches it. False
// while the narrowing migration's clearing pass and rebuildFeedIndex's refill
// leg are still in flight, and false if redis will not answer: consulting a
// partial index under-matches, where skipping it only costs a scan.
async function textIndexRebuilt(redis: RedisClientType): Promise<boolean> {
  try {
    return (await redis.hGet(META_KEY, TEXT_INDEX_META)) === TEXT_INDEX_VERSION
  } catch {
    return false
  }
}

// Which indexed events to give up when the store has to shed some, worst
// candidate first.
//
// Past events go first: a listings app can lose last week's show far more
// cheaply than next week's. Only then the furthest-future tail, so the events
// nearest to now — the ones every feed page leads with — are the last to go.
// The previous policy took the order zset's lowest slice outright, which is
// precisely backwards: it evicted the soonest events and kept 2027's.
//
// `spared` carries the age pass's refused-rescore survivors, which still hold
// stale pre-cutoff scores and would otherwise look like the oldest events in
// the store.
async function capacityVictims(
  redis: RedisClientType,
  need: number,
  nowMs: number,
  spared: Set<string>,
): Promise<string[]> {
  if (need <= 0) return []
  // Both reads are LIMIT-bounded to what could possibly be chosen — `need`
  // victims plus, at worst, every spared member sorting ahead of them. A store
  // one event over the cap must not transfer the whole index every five
  // minutes to find the one member to drop.
  const window = need + spared.size
  const past = await redis.zRangeByScore(ORDER_KEY, '-inf', `(${nowMs}`, {
    LIMIT: { offset: 0, count: window },
  })
  const victims = past.filter((m) => !spared.has(m)).slice(0, need)
  if (victims.length >= need) return victims
  // The highest-score head of the reversed index, so the furthest-future
  // member comes first. Rank bounds under REV rather than a score range with
  // LIMIT: the top of the whole index *is* the furthest future.
  //
  // Filtered against `victims` as well as `spared`: on a store small enough
  // that this rank window overlaps the past range above, a member already
  // chosen there would otherwise be returned twice — harmless for the delete
  // but it consumes `need` without evicting anything.
  const future = await redis.zRange(ORDER_KEY, 0, window - 1, { REV: true })
  const chosen = new Set(victims)
  const eligible = future.filter((m) => !spared.has(m) && !chosen.has(m))
  return [...victims, ...eligible.slice(0, need - victims.length)]
}

// Drop a set of events the index chose to give up, clearing the evicted
// repos' cached revs first.
//
// Unlike age eviction, these are events a repo walk would happily re-ingest,
// so their revs have to go with them: the rev-skip's invariant is "a matching
// rev means the index already holds everything that walk saw", and these URIs
// are about to break it.
//
// Revs are cleared BEFORE the members are deleted. A run that dies between the
// two leaves revs cleared over still-indexed events (a harmless re-walk),
// where the other order leaves deleted events under surviving revs — a
// coverage claim nothing can detect or heal, because no later trim can
// recompute which DIDs the vanished members belonged to.
//
// Only the rev is dropped: the cached pds/pdsAt stay valid (nothing about an
// eviction says the repo moved), and dropping the whole field would re-pay a
// PLC round trip per affected repo per sweep.
//
// Returns the error to defer, if clearing the revs failed in a way that still
// allowed the members to go.
async function evictIndexed(
  redis: RedisClientType,
  victims: string[],
): Promise<unknown | undefined> {
  if (!victims.length) return undefined
  let deferred: unknown
  let evictable = true
  const dids = didsOfUris(victims)
  if (dids.length) {
    const states = await redis.hmGet(REPO_STATE_KEY, dids)
    const pipe = redis.multi()
    const didsWithRev: string[] = []
    for (let i = 0; i < dids.length; i++) {
      const state = parseRepoState(states[i])
      if (state.rev === undefined) continue
      delete state.rev
      didsWithRev.push(dids[i])
      if (state.pds) pipe.hSet(REPO_STATE_KEY, dids[i], JSON.stringify(state))
      else pipe.hDel(REPO_STATE_KEY, dids[i])
    }
    if (didsWithRev.length > 0) {
      try {
        await pipe.exec()
      } catch (err) {
        deferred ??= err
        // The pipe mixes hSet (a write an OOM store refuses) with hDel.
        // Falling back to dropping the whole cached state is delete-only, so
        // it lands under maxmemory and keeps the rev-skip invariant; the cost
        // is one PLC re-resolve per affected repo on its next walk — the
        // degraded-path price of not keeping a lying rev.
        try {
          await redis.hDel(REPO_STATE_KEY, didsWithRev)
        } catch {
          // Revs could not be cleared at all: deleting the members now would
          // leave live revs claiming coverage of evicted events. Skip the
          // member deletes; the pass retries on the next sweep with the
          // original error already deferred.
          evictable = false
        }
      }
    }
  }
  if (evictable) await removeIndexed(redis, victims)
  return deferred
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
  // social members (actor-bearing, unenumerable). The sidecars ride along in
  // one MGET because their artists are index memberships nothing else knows
  // about (see facetRemovals).
  const [values, extrasValues, socialMembers, siblingRaws] = await Promise.all([
    redis.mGet(uris.map(eventKey)),
    redis.mGet(extrasKeysOfUris(uris)),
    redis.zRange(SOCIAL_ACTIVITY_KEY, 0, -1),
    siblingProbe.length
      ? redis.mGet(siblingProbe.map(eventKey))
      : Promise.resolve([]),
  ])
  const liveSiblings = new Set(
    siblingProbe.filter((_, i) => Boolean(siblingRaws[i])),
  )
  const socialDrops = membersForUris(socialMembers, new Set(uris))
  // The reads above run once for the whole batch; only the write pipeline is
  // chunked. Every caller's batch is unbounded — a sweep can age or evict
  // thousands of events at once — and one MULTI carrying ~55 commands per
  // event (deletes, two zset removals, one SREM per prefix) would be
  // server-buffered whole, on a redis that is plausibly already out of
  // memory. Chunking the reads as well would turn 5 round trips into hundreds.
  let pipe = redis.multi()
  let queued = 0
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
    const ev = parseEvent(values[i])
    if (ev) {
      for (const t of ev.tags) pipe.sRem(tagKey(t), uri)
      for (const p of eventPrefixes(ev)) pipe.sRem(textKey(p), uri)
    }
    for (const k of facetRemovals(ev, parseArtists(extrasValues[i]))) {
      pipe.sRem(k, uri)
    }
    // Flushed per REMOVE_CHUNK events rather than per command, so a chunk
    // boundary never splits one event's removals across two pipelines.
    if (++queued >= REMOVE_CHUNK && i < uris.length - 1) {
      await pipe.exec()
      pipe = redis.multi()
      queued = 0
    }
  }
  await pipe.exec()
}

// Reads below this point serve from Postgres when a database is configured;
// the `redis*` twin (which also covers the in-memory dev store) answers only
// when none exists — see pgRead.
export async function loadAllEvents(): Promise<VenueEvent[]> {
  return pgRead(
    (db) => pgLoadAllEvents(db, servingCutoffMs()),
    redisLoadAllEvents,
  )
}

async function redisLoadAllEvents(): Promise<VenueEvent[]> {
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
  return pgRead((db) => pgCountEvents(db, servingCutoffMs()), redisCountEvents)
}

// The redis leg on its own — exported for the one caller whose question is
// about the redis store specifically: ensureFresh's cold-sweep gate, which
// decides whether the store the sweep would REFILL is empty. Routing that
// probe through pgRead would let a populated pg store stand the sweep down
// while redis sits empty (see jetstream.ts).
export async function redisCountEvents(): Promise<number> {
  const redis = await getClient()
  if (!redis) return memory().byUri.size
  return redis.zCard(ORDER_KEY)
}

// The modes present in the index (see MODES_KEY), for the feed's mode picker.
export async function loadModes(): Promise<string[]> {
  return pgRead((db) => pgLoadModes(db, servingCutoffMs()), redisLoadModes)
}

async function redisLoadModes(): Promise<string[]> {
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
// must fall back to the load-everything path. Only one thing declines now: a
// feed index that has not finished backfilling, where serving a page would
// silently drop the events still missing from it. Filters that need a payload
// to decide no longer decline — they are served by streaming the ordered
// candidates a window at a time (see streamFeedPage).
export type FeedPage = {
  events: VenueEvent[]
  nextCursor: string | null
  matched: number
  // Whether `matched` is the match count or a floor under it. False when a
  // payload-dependent filter stopped the walk with candidates left to
  // inspect; the UI renders that as "N+". See isExactlyIndexed.
  matchedExact: boolean
  total: number
  modes: string[]
}

// Candidates for one filtered page, narrowed through the indexes as far as
// they go.
type FeedCandidates = {
  // Matching uris, or null for "every event in the feed index" — which is
  // both the unfiltered feed and the fallback when narrowing cannot be
  // trusted. An empty array is a real empty result, not an absence.
  uris: string[] | null
  // Whether these candidates are already exactly the match set, so the page
  // is their first slice and `matched` is their size.
  exact: boolean
}

// The geo filter's covering cells, or null when there is no geo filter or the
// search is too wide for the grid to narrow (see geoCoveringCells).
function geoFilterCells(filters: EventFilters): string[] | null {
  if (filters.lat === undefined || filters.lng === undefined) return null
  return geoCoveringCells(filters.lat, filters.lng, effectiveRadiusKm(filters))
}

// Narrow a filtered page through the index sets. Mirrors filterEvents: `q`
// goes through the token-prefix sets, `tag` through its tag set, `mode` and
// `artist` through theirs, and they all intersect — then the geo cells are
// unioned and intersected in memory, because a radius is a union of keys
// where every other facet is a single one.
//
// `location`, and anything the facet indexes are not yet built for, narrow
// nothing here and are left to the streaming filter's payload re-check.
async function narrowFeedCandidates(
  redis: RedisClientType,
  filters: EventFilters,
  facetsIndexed: boolean,
  textIndexed: boolean,
): Promise<FeedCandidates> {
  let exact = isExactlyIndexed(filters, facetsIndexed, textIndexed)
  const keys: string[] = []
  const q = filters.q?.trim()
  if (q && textIndexed) keys.push(...indexTokens(q).map(textKey))
  const tag = filters.tag?.trim()
  if (tag && tag !== 'all') keys.push(tagKey(tag))
  if (facetsIndexed) {
    const mode = filters.mode?.trim()
    if (mode && mode !== 'all') keys.push(modeKey(mode))
    const artist = filters.artist?.trim()
    if (artist && artist !== 'all') keys.push(artistKey(artist))
  }

  let uris: string[] | null = null
  if (keys.length) {
    uris =
      keys.length === 1
        ? await redis.sMembers(keys[0])
        : await redis.sInter(keys)
    // An empty intersection is ambiguous for a text query: an event the index
    // has not covered has no entries at all, so "no candidates" can mean "not
    // indexed" rather than "no matches". Widening to the whole feed index
    // hands the question to the streaming filter, whose payload re-check
    // answers it correctly either way. The other sets are authoritative, so
    // their empties stand.
    //
    // Not transient: with descriptions out of the haystack (VEN-971) a query
    // whose words appear only in prose always lands here, so it always pays
    // the full walk to return an empty page. The only bound is MAX_INDEXED,
    // which this same change raised 4x — so this got both more frequent and
    // more expensive, and the cost is real rather than theoretical.
    //
    // Taken anyway, because the alternatives are worse: gating on an
    // index-complete stamp under-matches (sidecar-only artists are outside
    // the prefix index entirely, see eventTokens), and indexing descriptions
    // again is what filled redis to maxmemory. A store that can answer the
    // query itself is the fix; this keyspace is being replaced by Postgres.
    if (!uris.length && q) {
      uris = null
      exact = false
    }
  }

  const cells = facetsIndexed ? geoFilterCells(filters) : null
  if (!cells) return { uris, exact }
  const inCells = await redis.sUnion(cells.map(geoCellKey))
  if (!uris) return { uris: inCells, exact }
  const keep = new Set(inCells)
  return { uris: uris.filter((u) => keep.has(u)), exact }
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
// The sidecars are fetched alongside the payloads rather than after them,
// which joinArtists cannot do (it only has parsed events, so it learns the
// keys too late). The extras key is derivable from the uri, so both reads are
// known up front — and halving the round trips per window is what keeps the
// streaming filter's doubling walk cheap, since it pays this per window
// rather than once per page.
async function hydrateWindow(
  redis: RedisClientType,
  uris: string[],
): Promise<VenueEvent[]> {
  if (!uris.length) return []
  const [values, extras] = await Promise.all([
    redis.mGet(uris.map(eventKey)),
    redis.mGet(extrasKeysOfUris(uris)),
  ])
  const out: VenueEvent[] = []
  for (let i = 0; i < uris.length; i++) {
    const parsed = parseEvent(values[i])
    if (parsed) out.push(mergeArtists(parsed, parseArtists(extras[i])))
  }
  return out
}

// The next `want` candidate sort keys in feed order, or fewer when the
// candidates run out — which is how the streaming walk learns it reached the
// end rather than paying a round trip to find out.
type FeedKeySource = (want: number) => Promise<FeedKey[]>

// Source over a narrowed candidate list. The keys are already in hand (one
// ZMSCORE of the narrowed uris), so a window is a slice and costs nothing.
function candidateKeySource(
  keys: FeedKey[],
  after: FeedCursor | null,
  nowMs: number,
): FeedKeySource {
  const rest = orderFeedKeysAfter(keys, after, nowMs)
  let at = 0
  return (want) => {
    const out = rest.slice(at, at + want)
    at += out.length
    return Promise.resolve(out)
  }
}

// Source straight off the feed-order index, for a request nothing narrowed.
// Each window resumes from the last key of the one before, so the walk never
// re-reads a key it has already seen.
function feedKeySource(
  redis: RedisClientType,
  nowMs: number,
  after: FeedCursor | null,
): FeedKeySource {
  let from = after
  return async (want) => {
    const batch = await walkFeedKeys(redis, nowMs, from, want)
    const last = batch.at(-1)
    if (last) from = cursorKeyOf(last, nowMs)
    return batch
  }
}

// Ceiling on a streaming window. Past this the doubling stops paying — one
// MGET of a thousand payloads is already transfer-bound rather than
// round-trip-bound, and a bigger one only raises the cost of the window that
// overshoots the page.
const STREAM_WINDOW_MAX = 1000

// Candidates a first page will read in one window to count the matches
// exactly rather than reporting a floor. Only the first page carries
// `matched` to the client (fetchEvents drops it from cursor pages), so only
// the first page pays this, and only when the candidate count is known — a
// walk over the whole feed index cannot be counted within any budget, so it
// does not try and reports a floor instead of reading a thousand payloads to
// still report one.
const STREAM_COUNT_BUDGET = 1000

// Fill one page by walking the ordered candidates in windows, hydrating each
// and applying the real filter predicate, until the page is full and one
// further match proves there is a next page — or the candidates run out.
//
// This is what replaces reading every candidate to serve one page. The whole
// filter runs on each window (not just the payload-dependent part), so the
// index narrowing above only ever has to be *conservative*: a superset costs
// a wider walk and never a wrong answer, and the two notions of "matches"
// cannot drift apart because there is only one.
//
// Windows start at the page plus one — so a filter that matches nearly
// everything pays exactly what the non-streaming path would — and double
// from there. Doubling is the part that matters: a fixed window would turn
// one big read into hundreds of small ones, and on a network redis the round
// trips, not the bytes, are what the page waits on. Sparse filters therefore
// reach the end of the store in a logarithmic number of round trips.
async function streamFeedPage(
  redis: RedisClientType,
  next: FeedKeySource,
  filters: EventFilters,
  limit: number,
  firstWant: number,
): Promise<{
  events: VenueEvent[]
  last: FeedKey | null
  hasMore: boolean
  matched: number
  matchedExact: boolean
}> {
  const events: VenueEvent[] = []
  let last: FeedKey | null = null
  let matched = 0
  let full = false
  let hasMore = false
  let want = firstWant
  for (;;) {
    const batch = await next(want)
    const exhausted = batch.length < want
    if (batch.length) {
      const kept = new Map(
        filterEvents(
          await hydrateWindow(
            redis,
            batch.map((k) => k.uri),
          ),
          filters,
        ).map((e) => [e.uri, e] as const),
      )
      for (const key of batch) {
        const event = kept.get(key.uri)
        if (event) matched++
        if (full) {
          // The page is already full, so the next match is where the
          // following page has to resume: `last` must stop short of it.
          // Non-matching candidates past that point are counted but not
          // consumed either — they belong to the next page's walk.
          if (event) hasMore = true
        } else {
          // Consumed by this page, match or not: a candidate the filter
          // rejected, or whose payload vanished, is one the next page must
          // not revisit.
          last = key
          if (event) {
            events.push(event)
            full = events.length >= limit
          }
        }
      }
    }
    // Exhausting the candidates is the only thing that makes `matched` the
    // real count; stopping early makes it a floor.
    if (exhausted) return { events, last, hasMore, matched, matchedExact: true }
    if (hasMore) return { events, last, hasMore, matched, matchedExact: false }
    want = Math.min(want * 2, STREAM_WINDOW_MAX)
  }
}

// An explicit candidate set put into feed order, by asking the feed-order
// index for their scores. Members and scores are both cheap — deciding which
// events belong on a page still costs no payload read; only the window that
// comes back is hydrated. Shared by the feed's narrowing filters and the
// venue page's by-repo narrowing, which differ only in how they name their
// candidates.
//
// A candidate missing from the feed index is an index entry for an event that
// is gone. Every caller checks feed-index readiness first, so it cannot be a
// backfill gap, and dropping it here is what keeps it off the page.
async function feedKeysOf(
  redis: RedisClientType,
  candidates: string[],
): Promise<FeedKey[]> {
  if (!candidates.length) return []
  const scores = await redis.zmScore(FEED_KEY, candidates)
  const keys: FeedKey[] = []
  for (let i = 0; i < candidates.length; i++) {
    const score = scores[i]
    if (score === null) continue
    keys.push({ t: feedScoreToT(score), uri: candidates[i] })
  }
  return keys
}

// One keyset page of such a set. The venue page's slice; loadFeedPage keeps
// its own, because it needs the ordered keys for the streaming walk its
// inexact filters fall back to.
async function sliceCandidates(
  redis: RedisClientType,
  candidates: string[],
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<{ window: FeedKey[]; hasMore: boolean; matched: number }> {
  const keys = await feedKeysOf(redis, candidates)
  const slice = sliceFeedKeys(keys, opts, nowMs)
  return { window: slice.keys, hasMore: slice.hasMore, matched: keys.length }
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
  return pgRead(
    (db) => pgLoadFeedPage(db, filters, opts, nowMs, servingCutoffMs()),
    () => redisLoadFeedPage(filters, opts, nowMs),
  )
}

async function redisLoadFeedPage(
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<FeedPage | null> {
  const after = decodeCursor(opts.cursor)
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)

  const redis = await getClient()
  if (!redis) return memoryFeedPage(filters, opts, nowMs, limit)

  // All independent of each other and of the page, so they travel with the
  // first round trip rather than adding three to it. The mode set joins them
  // only on the first page: fetchEvents discards `modes` for cursor pages, so
  // reading it per scroll page would be a wasted round trip in a change whose
  // point is removing them.
  const wantSummary = !opts.cursor
  const [total, feedCard, modes, facetVersion, textVersion] = await Promise.all(
    [
      redis.zCard(ORDER_KEY),
      redis.zCard(FEED_KEY),
      // The redis twin, NOT the switched loadModes(): this leg runs either
      // because pg is not serving or because a pg read just failed, and
      // re-entering the switch would at best stitch pg modes into a redis
      // page (a superset the picker offers with zero matches) and at worst
      // pay a second doomed pg round trip inside the fallback.
      wantSummary ? redisLoadModes() : [],
      getMeta(FACET_INDEX_META),
      getMeta(TEXT_INDEX_META),
    ],
  )
  if (total === 0) return emptyPage(0, modes)
  // A short feed index would silently drop the events missing from it. Decline
  // until the backfill (rebuildFeedIndex, run by the ingest pipeline) catches
  // up; the scan path answers correctly meanwhile.
  if (feedCard < total) return null

  const facetsIndexed = facetVersion === FACET_INDEX_VERSION
  // Same rule as the facet sets, for the same reason (VEN-971): the narrowing
  // migration unlinks the whole prefix index and rebuildFeedIndex refills it
  // chunk by chunk, so in between a token's set holds *some* of its events. An
  // incomplete set is worse than no set — it intersects non-empty, so the
  // empty-set widen below never fires and the page is served as an exact
  // match with an undercounted total.
  const textIndexed = textVersion === TEXT_INDEX_VERSION
  const { uris, exact } = await narrowFeedCandidates(
    redis,
    filters,
    facetsIndexed,
    textIndexed,
  )
  if (uris && !uris.length) return emptyPage(total, modes)

  // The narrowed candidates in feed order.
  const keys = uris ? await feedKeysOf(redis, uris) : []

  if (exact) {
    // The candidates are the matches, so the page is their first slice: one
    // window of payloads, and the count is a key count. This is the whole
    // point of the index path, so it stays a straight slice rather than
    // routing through the streaming walk for one extra payload read.
    let window: FeedKey[]
    let hasMore: boolean
    let matched: number
    if (uris) {
      matched = keys.length
      const slice = sliceFeedKeys(keys, { cursor: opts.cursor, limit }, nowMs)
      window = slice.keys
      hasMore = slice.hasMore
    } else {
      // Nothing narrows: every indexed event matches, so the count is the
      // index's own cardinality and the window comes straight off the zset.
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
    // whose payloads all vanished concurrently would otherwise hand back a
    // null cursor and strand the rest of the feed for that session.
    const last = window.at(-1)
    return {
      events,
      nextCursor: hasMore && last ? cursorOfFeedKey(last, nowMs) : null,
      matched,
      matchedExact: true,
      total,
      modes,
    }
  }

  // Inexact candidates: only a payload decides, so walk them in windows.
  // When the candidate count is known and small enough, the first window
  // covers all of it — one MGET that both fills the page and makes `matched`
  // the real count instead of a floor, which is the common shape of a geo or
  // artist filter. A walk over the whole feed index has no such bound and
  // starts at the page size.
  const countable =
    wantSummary && uris !== null && keys.length <= STREAM_COUNT_BUDGET
  // One more than the whole candidate set, so consuming all of it comes back
  // short and the walk *knows* it reached the end — the same trick the page
  // uses for hasMore. Asking for exactly the count would hit the window
  // boundary and report a floor over a set it had in fact counted. The extra
  // slot is free: the source is an in-memory slice.
  const firstWant = countable ? Math.max(limit + 1, keys.length + 1) : limit + 1
  const streamed = await streamFeedPage(
    redis,
    uris
      ? candidateKeySource(keys, after, nowMs)
      : feedKeySource(redis, nowMs, after),
    filters,
    limit,
    firstWant,
  )
  return {
    events: streamed.events,
    nextCursor:
      streamed.hasMore && streamed.last
        ? cursorOfFeedKey(streamed.last, nowMs)
        : null,
    matched: streamed.matched,
    matchedExact: streamed.matchedExact,
    total,
    modes,
  }
}

function emptyPage(total: number, modes: string[]): FeedPage {
  // Carries the real mode list: an empty *result* is not an empty store, and
  // hiding the picker here would make the same request offer different
  // filters depending on which read path served it.
  return {
    events: [],
    nextCursor: null,
    matched: 0,
    matchedExact: true,
    total,
    modes,
  }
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
  const modes = new Set<string>()
  const all: VenueEvent[] = []
  for (const raw of m.byUri.values()) {
    if (raw.mode) modes.add(raw.mode)
    all.push(joinMemoryArtists(m, raw))
  }
  // The same predicate the redis path re-checks each window with, over the
  // whole store at once — so every filter is answered here, including the
  // payload-dependent ones, and `matched` is always the real count.
  const candidates = filterEvents(all, filters)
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
    matchedExact: true,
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

// Backfill the feed-order index, the mode picker's set, and the facet
// indexes for events indexed before each existed. Returns how many feed
// members were written, for the cron log.
//
// Convergence is the whole point: loadFeedPage declines every request until
// the feed index covers ORDER_KEY, narrows nothing by mode/artist/geo until
// the facet indexes are marked built, and fetchEvents sources the mode picker
// from MODES_KEY on both read paths. If any of the three can fail to finish,
// the feed stays slow or the picker stays empty — silently, with the cron
// re-hauling the whole store every five minutes to no effect. Four things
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
//  - The facet indexes get a *version marker* rather than any cardinality
//    probe, written only once the walk has covered every member. Ingestion
//    writes into the same sets, so a count could never tell a built index
//    from a half-filled one — and the readers of a half-filled one lose
//    events instead of slowing down (see FACET_INDEX_META).
export async function rebuildFeedIndex(): Promise<number> {
  const redis = await getClient()
  if (!redis) return 0
  const [
    feedCard,
    orderCard,
    modeCard,
    facetVersion,
    textVersion,
    textCleared,
  ] = await Promise.all([
    redis.zCard(FEED_KEY),
    redis.zCard(ORDER_KEY),
    redis.sCard(MODES_KEY),
    getMeta(FACET_INDEX_META),
    getMeta(TEXT_INDEX_META),
    getMeta(TEXT_CLEARED_META),
  ])
  const needFeed = feedCard < orderCard
  const needModes = modeCard === 0 && orderCard > 0
  const needFacets = facetVersion !== FACET_INDEX_VERSION && orderCard > 0
  // The text leg waits for the clearing pass to have run (VEN-971): rebuilding
  // first would write entries the trim's not-yet-stamped migration then
  // unlinks, and the two would take turns undoing each other every sweep.
  const needText =
    textVersion !== TEXT_INDEX_VERSION &&
    textCleared === TEXT_INDEX_VERSION &&
    orderCard > 0
  if (!needFeed && !needModes && !needFacets && !needText) return 0

  const uris = await redis.zRange(ORDER_KEY, 0, -1)
  let written = 0
  const orphans: string[] = []
  const modeNames = new Set<string>()
  for (let i = 0; i < uris.length; i += FEED_BACKFILL_CHUNK) {
    const chunk = uris.slice(i, i + FEED_BACKFILL_CHUNK)
    // Which members of this chunk still need a score. When the mode set or
    // the facet indexes are missing, every payload has to be read anyway —
    // a mode, an artist, and a coordinate are only recoverable from records.
    const scores = needFeed ? await redis.zmScore(FEED_KEY, chunk) : null
    const unscored = scores ? chunk.filter((_, j) => scores[j] === null) : []
    const toRead = needModes || needFacets || needText ? chunk : unscored
    if (!toRead.length) continue
    const needsScore = new Set(unscored)
    // The sidecars ride alongside only when the facet indexes are being
    // built: they carry the artists, which live nowhere else.
    const [values, extrasValues] = await Promise.all([
      redis.mGet(toRead.map(eventKey)),
      needFacets ? redis.mGet(extrasKeysOfUris(toRead)) : null,
    ])
    const adds: Array<{ score: number; value: string }> = []
    const facetAdds = new Map<string, string[]>()
    // Text prefixes share facetAdds' per-key aggregation: events from one city
    // or one venue overlap heavily, so one variadic SADD per prefix beats one
    // command per event × prefix.
    const textAdds = new Map<string, string[]>()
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
      if (needText) {
        for (const prefix of eventPrefixes(ev)) {
          const key = textKey(prefix)
          const members = textAdds.get(key)
          if (members) members.push(uri)
          else textAdds.set(key, [uri])
        }
      }
      if (extrasValues) {
        // Both halves of the artist index, same as the two writers produce
        // between them (facetEntries plus upsertExtras).
        const entries = facetEntries(ev)
        for (const name of artistNames(parseArtists(extrasValues[j]))) {
          entries.push(artistKey(name))
        }
        // Aggregated per key across the chunk, like the upsert path: events
        // from one city share a geo cell, and one variadic SADD per key beats
        // one command per event.
        for (const key of entries) {
          const members = facetAdds.get(key)
          if (members) members.push(uri)
          else facetAdds.set(key, [uri])
        }
      }
    }
    if (adds.length) {
      await redis.zAdd(FEED_KEY, adds)
      written += adds.length
    }
    if (facetAdds.size) {
      const pipe = redis.multi()
      for (const [key, members] of facetAdds) pipe.sAdd(key, members)
      await pipe.exec()
    }
    if (textAdds.size) {
      // Flushed per TEXT_REBUILD_KEYS keys, not per chunk: a 500-event chunk
      // produces thousands of distinct prefixes, and this leg runs exactly
      // once — on the tick where redis is most likely still at maxmemory.
      let pipe = redis.multi()
      let queued = 0
      for (const [key, members] of textAdds) {
        pipe.sAdd(key, members)
        if (++queued >= TEXT_REBUILD_KEYS) {
          await pipe.exec()
          pipe = redis.multi()
          queued = 0
        }
      }
      if (queued) await pipe.exec()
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
  // Last, and only on a walk that ran to completion: this is what lets
  // readers trust the facet sets, so a run the cron cut short must leave it
  // unset and be re-walked rather than half-believed.
  if (needFacets) await setServingMeta(FACET_INDEX_META, FACET_INDEX_VERSION)
  // Same rule as the facet stamp: only a walk that reached the end may claim
  // the index is complete, so a run the cron cut short is re-walked rather
  // than half-believed.
  if (needText) await setServingMeta(TEXT_INDEX_META, TEXT_INDEX_VERSION)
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
  return pgRead(
    (db) => pgLoadEventByUris(db, uris, servingCutoffMs()),
    () => redisLoadEventByUris(uris),
  )
}

async function redisLoadEventByUris(
  uris: string[],
): Promise<VenueEvent | null> {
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
  return pgRead(
    (db) => pgLoadEventsByUris(db, uris, servingCutoffMs()),
    () => redisLoadEventsByUris(uris),
  )
}

async function redisLoadEventsByUris(uris: string[]): Promise<VenueEvent[]> {
  const redis = await getClient()
  const events = await readEventRecords(redis, uris)
  if (!events.length) return []
  if (!redis) {
    const m = memory()
    return events.map((e) => joinMemoryArtists(m, e))
  }
  return joinArtists(redis, events)
}

// The same point lookup without the artists join — for readers that only touch
// fields the stored record already carries. The join is a second MGET over
// every URI read, so a caller that discards artists should not pay for it: the
// venue-name derivation reads `locations` and nothing else, over up to
// VENUE_NAME_SCAN_CAP events per repo (VEN-862).
export async function loadEventRecordsByUris(
  uris: string[],
): Promise<VenueEvent[]> {
  return pgRead(
    (db) => pgLoadEventRecordsByUris(db, uris, servingCutoffMs()),
    async () => readEventRecords(await getClient(), uris),
  )
}

async function readEventRecords(
  redis: RedisClientType | null,
  uris: string[],
): Promise<VenueEvent[]> {
  const wanted = [...new Set(uris)]
  if (!wanted.length) return []
  if (!redis) {
    const m = memory()
    return wanted
      .map((u) => m.byUri.get(u))
      .filter((e): e is VenueEvent => Boolean(e))
  }
  const values = await redis.mGet(wanted.map(eventKey))
  return values.map(parseEvent).filter((e): e is VenueEvent => e !== null)
}

export async function loadEventsByTag(tag: string): Promise<VenueEvent[]> {
  const t = tag.trim()
  if (!t) return []
  return pgRead(
    (db) => pgLoadEventsByTag(db, t, servingCutoffMs()),
    () => redisLoadEventsByTag(t),
  )
}

async function redisLoadEventsByTag(t: string): Promise<VenueEvent[]> {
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
// The verify runs AFTER the artists join, because matchesQuery reads the
// merged event: a sidecar replaces the record's artists (mergeArtists), so
// verifying the raw record would keep a credit the sidecar removed — the
// feed's streaming filter and the memory scan both match merged, and the
// map plots this function's answer unfiltered.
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
    if (parsed) out.push(parsed)
  }
  const joined = await joinArtists(redis, out)
  return needsVerify ? joined.filter((e) => matchesQuery(e, q)) : joined
}

// How a per-DID question is answered without hauling the full index out: the
// DID is the authority segment of every stored at:// URI, so the order zset's
// members (one round trip of strings, no payloads) can be narrowed by prefix
// before any event body is fetched. No separate did index to migrate or keep
// in sync, and one read no matter how many DIDs are asked for — following ten
// venues costs one scan instead of ten.
//
// The trailing slash is load-bearing: without it `did:plc:venue` would claim
// `did:plc:venuecms`'s events.
function didPrefixes(dids: string[]): (readonly [string, string])[] {
  return [...new Set(dids.map((d) => d.trim()).filter(Boolean))].map(
    (d) => [`at://${d}/`, d] as const,
  )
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
// aggregator's 50k URIs into an array it will throw away (VEN-862). The scan
// itself is not shortened — any DID may still have a URI at the far end — only
// what is kept.
export async function loadEventUrisByDids(
  dids: string[],
  opts: { perDidLimit?: number } = {},
): Promise<Map<string, string[]>> {
  return pgRead(
    (db) => pgLoadEventUrisByDids(db, dids, servingCutoffMs(), opts),
    () => redisLoadEventUrisByDids(dids, opts),
  )
}

async function redisLoadEventUrisByDids(
  dids: string[],
  opts: { perDidLimit?: number } = {},
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const prefixes = didPrefixes(dids)
  if (!prefixes.length) return out
  for (const [, did] of prefixes) out.set(did, [])
  // One over the caller's limit, so "at the limit" stays distinguishable from
  // "over it" — the cap's whole verdict.
  const keep = opts.perDidLimit === undefined ? Infinity : opts.perDidLimit + 1
  const push = (did: string, uri: string) => {
    const own = out.get(did)
    if (own && own.length < keep) own.push(uri)
  }
  const redis = await getClient()
  if (!redis) {
    for (const e of memory().byUri.values()) push(e.did, e.uri)
    return out
  }
  for (const uri of await redis.zRange(ORDER_KEY, 0, -1)) {
    const hit = prefixes.find(([p]) => uri.startsWith(p))
    if (hit) push(hit[1], uri)
  }
  return out
}

// Events published by one repo. Everything this repo ever indexed, so the
// venue page reaches for loadVenueEventsPage instead (VEN-862) — this stays
// for the callers that genuinely need the whole set.
export async function loadEventsByDid(did: string): Promise<VenueEvent[]> {
  return loadEventsByDids([did])
}

// Several repos at once, for callers that have a set of them — the For You
// feed's followed venues.
export async function loadEventsByDids(dids: string[]): Promise<VenueEvent[]> {
  const byDid = await loadEventUrisByDids(dids)
  return loadEventsByUris([...byDid.values()].flat())
}

// Which of these repos have at least one indexed event — the follow gate's
// question, answered from the order zset's URI strings alone: no event
// bodies, no parses, no artists join, where loadEventsByDids would haul
// every event those publishers ever indexed just to be counted.
//
// Its own loop rather than loadEventUrisByDids, because the question is
// existence and not enumeration: it stops at the first hit per DID instead of
// materialising every URI an aggregator ever published to decide a boolean.
export async function didsWithEvents(dids: string[]): Promise<Set<string>> {
  return pgRead(
    (db) => pgDidsWithEvents(db, dids, servingCutoffMs()),
    () => redisDidsWithEvents(dids),
  )
}

async function redisDidsWithEvents(dids: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const prefixes = didPrefixes(dids)
  if (!prefixes.length) return out
  const redis = await getClient()
  if (!redis) {
    const wanted = new Set(prefixes.map(([, did]) => did))
    for (const e of memory().byUri.values()) {
      if (wanted.has(e.did)) out.add(e.did)
    }
    return out
  }
  for (const uri of await redis.zRange(ORDER_KEY, 0, -1)) {
    const hit = prefixes.find(([p]) => uri.startsWith(p))
    if (hit) out.add(hit[1])
    if (out.size === prefixes.length) break
  }
  return out
}

// One page of a single repo's events, in the same feed order and under the
// same keyset cursor as the index feed. The venue page's read: rendering a
// repo's whole history put a megabyte of HTML on the wire for an aggregator
// repo and read every one of its payloads to get there (VEN-862). This reads
// the repo's URIs as strings, orders them by their feed-index scores, and
// hydrates only the window it returns.
//
// `null` means the same thing it does in loadFeedPage: not servable from the
// indexes, so the caller must fall back to the load-everything path. The only
// reason here is a feed index that has not finished backfilling, which would
// otherwise silently drop the events missing from it.
//
// What this does NOT get rid of: index traffic. The by-prefix narrowing reads
// every member of the order index, and then echoes the repo's whole candidate
// list back as ZMSCORE arguments — both per page of the scroll, where the
// unfiltered feed pays a bounded zRangeByScore. That is the price of having no
// DID-keyed index (see didPrefixes), and it is the same price every other
// per-DID read in this module pays. What it buys is the thing that actually
// hurt: payload reads and rendered HTML now scale with the page, not with the
// repo. The traffic is strings either way, and for the aggregator repo this
// issue is about, the repo IS most of the index, so the scan is close to the
// work the answer needs anyway. A DID-keyed zset is the fix if production
// numbers ever ask for it.
export type VenueEventsPage = {
  events: VenueEvent[]
  nextCursor: string | null
  // How many events this repo has indexed, across all pages.
  matched: number
}

function emptyVenuePage(): VenueEventsPage {
  return { events: [], nextCursor: null, matched: 0 }
}

export async function loadVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage | null> {
  return pgRead(
    (db) => pgLoadVenueEventsPage(db, did, opts, nowMs, servingCutoffMs()),
    () => redisLoadVenueEventsPage(did, opts, nowMs),
  )
}

async function redisLoadVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage | null> {
  const target = did.trim()
  if (!target) return emptyVenuePage()
  const redis = await getClient()
  if (!redis) return memoryVenueEventsPage(target, opts, nowMs)
  const [total, feedCard] = await Promise.all([
    redis.zCard(ORDER_KEY),
    redis.zCard(FEED_KEY),
  ])
  if (total === 0) return emptyVenuePage()
  // Same readiness gate as the feed: a short feed index would drop the events
  // missing from it. Decline until rebuildFeedIndex catches up; the scan path
  // answers correctly meanwhile.
  if (feedCard < total) return null
  // The redis twin, not the switched loadEventUrisByDids: re-entering the
  // switch inside a fallback leg could slice pg-supplied URIs against redis
  // payloads (see redisLoadFeedPage's modes note).
  const candidates =
    (await redisLoadEventUrisByDids([target])).get(target) ?? []
  if (!candidates.length) return emptyVenuePage()
  const slice = await sliceCandidates(redis, candidates, opts, nowMs)
  const events = await hydrateWindow(
    redis,
    slice.window.map((k) => k.uri),
  )
  // From the window's last sort key, not the last hydrated event — see
  // loadFeedPage.
  const last = slice.window.at(-1)
  return {
    events,
    nextCursor: slice.hasMore && last ? cursorOfFeedKey(last, nowMs) : null,
    matched: slice.matched,
  }
}

// Memory-store counterpart, so dev and tests exercise the same page shape and
// ordering without a redis server (see memoryFeedPage).
function memoryVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): VenueEventsPage {
  const m = memory()
  const own = [...m.byUri.values()]
    .filter((e) => e.did === did)
    .map((e) => joinMemoryArtists(m, e))
  const byUri = new Map(own.map((e) => [e.uri, e]))
  const slice = sliceFeedKeys(
    own.map((e) => ({ t: startInstantMs(e.startsAt), uri: e.uri })),
    opts,
    nowMs,
  )
  const last = slice.keys.at(-1)
  return {
    events: slice.keys.flatMap((k) => {
      const e = byUri.get(k.uri)
      return e ? [e] : []
    }),
    nextCursor: slice.hasMore && last ? cursorOfFeedKey(last, nowMs) : null,
    matched: own.length,
  }
}

// Store-level candidate narrowing for text search. The redis path intersects
// token-prefix sets instead of hauling the whole index out per keystroke; the
// memory path scans with the same `matchesQuery` semantics, so results agree.
async function searchEventsByText(q: string): Promise<VenueEvent[]> {
  return pgRead(
    (db) => pgSearchTextEvents(db, q, servingCutoffMs()),
    () => redisSearchEventsByText(q),
  )
}

async function redisSearchEventsByText(q: string): Promise<VenueEvent[]> {
  const redis = await getClient()
  if (!redis) return scanMemoryEvents(q)
  const tokens = indexTokens(q)
  // The redis twin, not the switched loadAllEvents (here and in the widen
  // below): this leg runs when pg is not serving or just failed, and
  // re-entering the switch would pay a second doomed pg round trip — or
  // answer a redis search from pg's store mid-fallback.
  if (!tokens.length) return redisLoadAllEvents()
  // An index mid-rebuild holds only some of each token's events, so consulting
  // it would under-match with nothing to catch it — the fallback below only
  // fires on a *fully* empty intersection. Gated like the feed path's
  // `textIndexed` (VEN-971).
  const uris = (await textIndexRebuilt(redis))
    ? await redis.sInter(tokens.map(textKey))
    : []
  if (!uris.length) {
    // Events the index has not covered have no entries, so an empty
    // intersection falls back to a full scan. Three populations rely on it:
    // events written before the prefix index existed, every event during the
    // re-walk the narrowing migration forces, and artists that exist only in
    // the extras sidecar — `eventPrefixes` reads the record payload, which for
    // atproto events never carries `artists`, while the read paths join the
    // sidecar in before matching.
    //
    // Deliberately NOT gated on the index being "complete". That was tried, to
    // skip the scan a description-only query now provokes, and it silently
    // lost sidecar-artist search: no stamp can mean "the index covers
    // everything `matchesQuery` reads" while those two haystacks differ.
    //
    // Known cost, accepted: with descriptions out of the haystack, a query
    // whose words appear only in prose reaches this scan and then returns
    // nothing — a whole-store read to produce an empty page. The bound is
    // MAX_INDEXED, and the fix is a store that can answer the query itself
    // (Postgres), not a cleverer guess about when the index is trustworthy.
    const all = await redisLoadAllEvents()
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
  return pgRead(
    (db) => pgFacetCandidateEvents(db, q, cap, Date.now(), servingCutoffMs()),
    () => redisFacetCandidateEvents(q, cap),
  )
}

async function redisFacetCandidateEvents(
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
  const uris = (await textIndexRebuilt(redis))
    ? await redis.sInter(tokens.map(textKey))
    : []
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
  // narrowFeedCandidates both ignore; taking it literally here would narrow to a tag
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
  await dualWrite(
    () => setServingMeta(field, value),
    () => pgMirror((db) => pgSetMeta(db, field, value)),
  )
}

// The serving-store leg of setMeta alone, for the cron's write-probe
// preflight: the probe exists to detect the *serving* store refusing writes
// (redis at maxmemory), and probing through the mirror would turn a
// Postgres-only outage into a full pipeline stand-down — the opposite of the
// pgMirror contract, under which the redis legs keep ingesting while only
// the rev stamps are held back. Everything else writes meta through setMeta.
export async function setServingMeta(
  field: string,
  value: string,
): Promise<void> {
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
  const serving = async () => {
    if (!redis) {
      for (const d of cleaned) memory().knownRepos.add(d)
      return
    }
    await redis.sAdd(REPOS_KEY, cleaned)
  }
  await dualWrite(serving, () =>
    pgMirrorLogged((db) => pgAddKnownRepos(db, cleaned)),
  )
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
  const serving = async () => {
    if (!redis) {
      memory().repoSync.set(key, atMs)
      return
    }
    await redis.hSet(REPO_SYNC_KEY, key, String(atMs))
  }
  await dualWrite(serving, () =>
    pgMirror((db) => pgMarkRepoSynced(db, key, atMs)),
  )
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
// Which store lineage a repo's complete walks have been feeding. A rev-skip
// is only sound when the walk that stamped the rev wrote into the store that
// now serves reads: Postgres only holds what the stage-2 dual-write has seen,
// so a repo whose last complete walk predates it has events in redis alone —
// and the rev-skip would hide them from the pg-served read path forever.
// Bumping this constant forces exactly one full re-walk per repo (resumable,
// stalest-first, under the sweep's normal budget), after which the skip is
// trusted again. Generation 1 was the redis-only store (stamped implicitly —
// an absent `gen` means a pre-Postgres walk); 2 is the dual-written store
// Postgres serves from.
export const STORE_GENERATION = 2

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
    if (typeof parsed.gen === 'number' && Number.isFinite(parsed.gen)) {
      state.gen = parsed.gen
    }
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
  const serving = async () => {
    if (!redis) {
      memory().repoState.set(key, { ...state })
      return
    }
    await redis.hSet(REPO_STATE_KEY, key, JSON.stringify(state))
  }
  await dualWrite(serving, () =>
    pgMirror((db) => pgSetRepoState(db, key, state)),
  )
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
  const serving = async () => {
    if (!redis) {
      memory().venuePresence.set(key, json)
      return
    }
    await redis.hSet(VENUE_PRESENCE_KEY, key, json)
  }
  // Propagating on purpose: the backfill's presence heal reports 'failed'
  // (and sets presenceFailed, so the rev-skip retries) only when this
  // throws — a swallowed Postgres failure would be stamped as synced and
  // never revisited. The one caller that must not fail on the mirror (the
  // venue claim) bounds and catches it at the call site instead.
  await dualWrite(serving, () =>
    pgMirror((db) => pgSetVenuePresence(db, key, json)),
  )
}

export async function getVenuePresence(did: string): Promise<string | null> {
  return pgRead(
    (db) => pgGetVenuePresence(db, did),
    () => redisGetVenuePresence(did),
  )
}

async function redisGetVenuePresence(did: string): Promise<string | null> {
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
  const serving = async () => {
    if (!redis) {
      memory().venuePresence.delete(key)
      return
    }
    await redis.hDel(VENUE_PRESENCE_KEY, key)
  }
  await dualWrite(serving, () =>
    pgMirror((db) => pgDeleteVenuePresence(db, key)),
  )
}

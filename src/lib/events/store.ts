import '@tanstack/react-start/server-only'
import { createClient } from 'redis'
import type { RedisClientType } from 'redis'
import {
  activityMember,
  activityMembersForUri,
  activityScore,
  deriveActivity,
  parseActivityEntry,
} from '#/lib/activity/derive'
import { envNumber, eventTimeMs, ingestCutoffMs } from './parse'
import { MAX_PREFIX, eventPrefixes, matchesQuery, queryTokens } from './text'
import type { ActivityEntry } from '#/lib/activity/types'
import type { EventArtist, EventFilters, VenueEvent } from './types'

const KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'venue:v1'
const MAX_INDEXED = envNumber(process.env.REDIS_MAX_INDEXED, 5000)
const MAX_ACTIVITY = envNumber(process.env.REDIS_MAX_ACTIVITY, 500)

const REDIS_URL = process.env.REDIS_URL

type MemoryStore = {
  byUri: Map<string, VenueEvent>
  tagIndex: Map<string, Set<string>>
  extrasByUri: Map<string, EventArtist[]>
  knownRepos: Set<string>
  repoSync: Map<string, number>
  repoState: Map<string, RepoState>
  meta: Record<string, string>
  venuePresence: Map<string, string>
  // Mirrors the redis activity zset: serialized entry → score, so re-adding
  // an identical member updates its score instead of duplicating.
  activity: Map<string, number>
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
    extrasByUri: new Map(),
    knownRepos: new Set(),
    repoSync: new Map(),
    repoState: new Map(),
    meta: {},
    venuePresence: new Map(),
    activity: new Map(),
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
function extrasKey(uri: string) {
  return `${KEY_PREFIX}:extras:${uri}`
}
function cidKey(uri: string) {
  return `${KEY_PREFIX}:cid:${uri}`
}
function textKey(prefix: string) {
  return `${KEY_PREFIX}:text:${prefix}`
}
const ORDER_KEY = `${KEY_PREFIX}:events:by-start`
const ACTIVITY_KEY = `${KEY_PREFIX}:activity`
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
  const extras = await redis.mGet(events.map((e) => extrasKey(e.uri)))
  return events.map((e, i) => mergeArtists(e, parseArtists(extras[i])))
}

// The event record and its extras sidecar live in disjoint keys and are never
// merged at write time. Both sides may arrive in any order (or concurrently)
// during replay; because their writes touch different keys there is no
// read-modify-write race, and `loadAll`/`loadByTag` recombine them at read.
export async function upsertEvent(event: VenueEvent): Promise<void> {
  return upsertEvents([event])
}

// Keep the serialized-member map a faithful zset model: identical members
// re-score, and the oldest falls off past the capacity bound. One insert
// can overflow by at most one, so eviction is a single min-score scan.
function pushActivityMemory(m: MemoryStore, entry: ActivityEntry): void {
  m.activity.set(activityMember(entry), activityScore(entry))
  while (m.activity.size > MAX_ACTIVITY) {
    let min: [string, number] | undefined
    for (const e of m.activity) {
      if (!min || e[1] < min[1]) min = e
    }
    if (!min) return
    m.activity.delete(min[0])
  }
}

// Mirror of the redis removal paths: an event leaving the store takes its
// activity members with it, so the log never pages over permanently
// unjoinable entries.
function removeActivityMemory(m: MemoryStore, uri: string): void {
  for (const member of activityMembersForUri(uri)) m.activity.delete(member)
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
      if (entry) pushActivityMemory(m, entry)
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

// Newest-first page of the activity log. Entries are not joined to events
// here: the log may reference events that were since deleted or aged out,
// and the read path drops those at hydration instead of the store scanning
// members on every event removal.
export async function loadActivity(limit = 100): Promise<ActivityEntry[]> {
  if (limit <= 0) return []
  const redis = await getClient()
  const raw = redis
    ? await redis.zRangeWithScores(ACTIVITY_KEY, 0, limit - 1, { REV: true })
    : [...memory().activity.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([value, score]) => ({ value, score }))
  return raw
    .map((m) => parseActivityEntry(m.value, m.score))
    .filter((e): e is ActivityEntry => e !== null)
}

// Upsert the com.venuecms.event.extras sidecar for the event at `targetUri`.
// The sidecar may arrive before its event during replay, so it is stored in its
// own key and only combined with the event at read time.
export async function upsertExtras(
  targetUri: string,
  artists: EventArtist[],
): Promise<void> {
  if (!artists.length) {
    await deleteExtras(targetUri)
    return
  }
  const redis = await getClient()
  if (!redis) {
    memory().extrasByUri.set(targetUri, artists)
    return
  }
  await redis.set(extrasKey(targetUri), JSON.stringify(artists))
}

export async function deleteExtras(targetUri: string): Promise<void> {
  const redis = await getClient()
  if (!redis) {
    memory().extrasByUri.delete(targetUri)
    return
  }
  await redis.del(extrasKey(targetUri))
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
    m.extrasByUri.delete(uri)
    removeActivityMemory(m, uri)
    return
  }
  const existing = parseEvent(await redis.get(eventKey(uri)))
  const pipe = redis.multi()
  pipe.del(eventKey(uri))
  pipe.del(extrasKey(uri))
  pipe.del(cidKey(uri))
  pipe.zRem(ORDER_KEY, uri)
  pipe.zRem(ACTIVITY_KEY, activityMembersForUri(uri))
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
      m.extrasByUri.delete(e.uri)
      removeActivityMemory(m, e.uri)
      for (const t of e.tags) {
        m.tagIndex.get(t.toLowerCase())?.delete(e.uri)
      }
    }
    // Activity shares the ingest horizon: entries about events old enough
    // to age out of the store are no longer news.
    for (const [member, score] of m.activity) {
      if (score < cutoffMs) m.activity.delete(member)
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
  const values = await redis.mGet(uris.map(eventKey))
  const pipe = redis.multi()
  for (let i = 0; i < uris.length; i++) {
    const uri = uris[i]
    pipe.del(eventKey(uri))
    pipe.del(extrasKey(uri))
    pipe.del(cidKey(uri))
    pipe.zRem(ORDER_KEY, uri)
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
    return [...m.byUri.values()].map((e) =>
      mergeArtists(e, m.extrasByUri.get(e.uri)),
    )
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
      if (e) return mergeArtists(e, m.extrasByUri.get(uri))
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

// Batch point lookup for the activity join: exactly the requested URIs
// (one MGET), artists joined, misses dropped — never the whole index.
export async function loadEventsByUris(uris: string[]): Promise<VenueEvent[]> {
  if (!uris.length) return []
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    return uris
      .map((u) => m.byUri.get(u))
      .filter((e): e is VenueEvent => Boolean(e))
      .map((e) => mergeArtists(e, m.extrasByUri.get(e.uri)))
  }
  const values = await redis.mGet(uris.map(eventKey))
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
      .map((e) => mergeArtists(e, m.extrasByUri.get(e.uri)))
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
    const merged = mergeArtists(e, m.extrasByUri.get(e.uri))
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
  const d = did.trim()
  if (!d) return []
  const redis = await getClient()
  if (!redis) {
    const m = memory()
    return [...m.byUri.values()]
      .filter((e) => e.did === d)
      .map((e) => mergeArtists(e, m.extrasByUri.get(e.uri)))
  }
  const prefix = `at://${d}/`
  const uris = (await redis.zRange(ORDER_KEY, 0, -1)).filter((u) =>
    u.startsWith(prefix),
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
  if (filters.tag) return loadEventsByTag(filters.tag)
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

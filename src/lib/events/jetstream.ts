import '@tanstack/react-start/server-only'
import WebSocket from 'ws'
import type { EventFilters, VenueEvent } from './types'
import {
  DAY_MS,
  EXTRAS_COLLECTION,
  atUri,
  envNumber,
  eventCollections,
  extrasTargetUris,
  ingestCutoffMs,
  parseAtUri,
  toArtists,
  toEvent,
  withinIngestHorizon,
} from './parse'
import { backfillDueRepos, registerSeedDids } from './backfill'
import { discoverReposIfDue } from './discovery'
import { compareEventsForFeed } from './page'
import {
  acquireIngestLease,
  addKnownRepo,
  countEvents,
  deleteEvent,
  deleteExtras,
  deleteRsvpActivity,
  deleteVenuePresence,
  getMeta,
  isIngestLeaseHeld,
  loadAllEvents,
  loadEventsByDid,
  rebuildFeedIndex,
  releaseIngestLease,
  searchEvents,
  setMeta,
  setVenuePresence,
  trimStore,
  upsertEvent,
  upsertExtras,
  upsertRsvpActivity,
} from './store'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '#/lib/venues/types'
import { RSVP_COLLECTION } from '#/lib/rsvp/types'
import { parseRsvpStatus } from '#/lib/rsvp/rsvp'
import { isObject } from '#/lib/utils'
import type { RsvpActivityUpsert } from './store'

const COLLECTIONS = eventCollections()
const COLLECTION_SET = new Set(COLLECTIONS)
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? 'jetstream2.us-east.bsky.network'
const HISTORY_DAYS = envNumber(process.env.JETSTREAM_HISTORY_DAYS, 30)
const MAX_LOOKBACK_DAYS = envNumber(process.env.JETSTREAM_MAX_LOOKBACK_DAYS, 30)
const REPLAY_MS = envNumber(process.env.JETSTREAM_REPLAY_MS, 55_000)
const IDLE_MS = envNumber(process.env.JETSTREAM_IDLE_MS, 20_000)
const REFRESH_MS = envNumber(process.env.JETSTREAM_REFRESH_MS, 60_000)
// Cross-instance lease held for one cron run, so a pipeline that outlives its
// own invocation cannot be overlapped by the next tick. There is no release —
// the TTL is the contract — which pins it to the deployment config: it must
// cover the whole run (/api/cron/replay has maxDuration 300 in
// nitro.config.ts, so a shorter TTL would leave the run's tail unleased and
// invite exactly the overlap ingestThenTrim forbids) and it must not outlast
// the cron interval (*/5 in vercel.json, so a wedged lease expires by the
// next tick instead of skipping ticks forever). Those bound it from both
// sides at 300s. A run that genuinely uses its full budget may make the next
// tick stand down; that is the intended outcome, not a stall.
const INGEST_LEASE_MS = envNumber(process.env.INGEST_LEASE_MS, 300_000)

type Replay = { promise: Promise<void>; startedAt: number }
const replayKey = '__venue_events_replay__'
type G = typeof globalThis & Record<string, Replay | undefined>
function getInflight(): Replay | null {
  return (globalThis as G)[replayKey] ?? null
}
function setInflight(r: Replay | null) {
  ;(globalThis as G)[replayKey] = r ?? undefined
}

// Choose the replay cursor (ms). Resume from the last recorded position, but
// never begin more than `maxLookbackDays` in the past. Jetstream throttles
// historical backfill (it replays the whole network's identity/account events
// alongside our sparse commits, ~hours of event-time per run), so an unbounded
// gap — a cold start or a long outage — would take days to reach the live edge
// and newly-created events would never surface. Capping the lookback trades
// deep history for freshness; on a cold start we begin `historyDays` back.
export function computeReplayCursorMs(
  storedMs: number | null,
  nowMs: number,
  historyDays: number,
  maxLookbackDays: number,
): number {
  const floor = nowMs - maxLookbackDays * DAY_MS
  const base = storedMs ?? nowMs - historyDays * DAY_MS
  return Math.min(Math.max(base, floor), nowMs)
}

// Per-process cache of DIDs already persisted this lifetime, so a busy repo
// doesn't issue a redis write on every single commit.
const registeredRepos = new Set<string>()
function rememberRepo(did: string) {
  if (registeredRepos.has(did)) return
  registeredRepos.add(did)
  void addKnownRepo(did).catch(() => undefined)
}

// Single-flight guards so overlapping cold-load / stale-refresh / cron triggers
// don't run duplicate concurrent backfills (mirrors the replay() inflight guard).
// The staleness guard matters for the same reason it does on replay(): the map
// is module-scoped, so a sweep abandoned by awaitWithBudget and then frozen by
// the end of its invocation leaves an entry that will never settle. Joining it
// unbounded would hang the pipeline's backfill stage for the whole run and
// never reach the trim.
const backfillInflight = new Map<
  string,
  { promise: Promise<void>; startedAt: number }
>()
const BACKFILL_STALE_MS = envNumber(process.env.BACKFILL_STALE_MS, 300_000)

function singleFlightBackfill(
  scope: string,
  run: () => Promise<void>,
  nowMs: number = Date.now(),
): Promise<void> {
  const existing = backfillInflight.get(scope)
  if (existing && nowMs - existing.startedAt < BACKFILL_STALE_MS) {
    return existing.promise
  }
  const entry: { promise: Promise<void>; startedAt: number } = {
    promise: Promise.resolve(),
    startedAt: nowMs,
  }
  entry.promise = run().finally(() => {
    if (backfillInflight.get(scope) === entry) backfillInflight.delete(scope)
  })
  backfillInflight.set(scope, entry)
  return entry.promise
}

// Retention-independent sync via listRecords (fast plain HTTP, unlike a firehose
// replay): ask the relay for every repo on the network holding our event
// collections (no predefined DIDs needed), then backfill the due slice of the
// known-repo set — batched, so each run stays inside serverless limits.
// Every sweep — cold first-paint (small batchSize) or cron (full) — shares
// one single-flight key: sync stamps are written per-repo as each finishes,
// so two concurrent sweeps would select and re-pull the same stalest slice.
// A joiner may get back an in-flight sweep of a different size; the remaining
// backlog drains on the next trigger. An explicit batchSize of 0 means sweep
// nothing (hence the undefined check, not truthiness).
function runBackfill(batchSize?: number): Promise<void> {
  return singleFlightBackfill('all', async () => {
    await registerSeedDids().catch(() => undefined)
    await discoverReposIfDue()
    await backfillDueRepos(batchSize !== undefined ? { batchSize } : {}).catch(
      () => undefined,
    )
  })
}

export type JetstreamMessage = {
  did?: string
  time_us?: number
  kind?: string
  commit?: {
    operation?: string
    collection?: string
    rkey?: string
    cid?: string
    record?: Record<string, unknown>
  }
}

// Store writers the commit dispatch goes through, injectable so the mapping
// from firehose commits to store mutations is unit-testable without a socket.
// `typeof` ties each signature to store.ts (same convention as BackfillDeps),
// so a store signature change is a compile error here, not silent drift.
export type CommitWriters = {
  upsertEvent: typeof upsertEvent
  deleteEvent: typeof deleteEvent
  upsertExtras: typeof upsertExtras
  deleteExtras: typeof deleteExtras
  setVenuePresence: typeof setVenuePresence
  deleteVenuePresence: typeof deleteVenuePresence
  upsertRsvpActivity: typeof upsertRsvpActivity
  deleteRsvpActivity: typeof deleteRsvpActivity
  rememberRepo: (did: string) => void
}

const storeWriters: CommitWriters = {
  upsertEvent,
  deleteEvent,
  upsertExtras,
  deleteExtras,
  setVenuePresence,
  deleteVenuePresence,
  upsertRsvpActivity,
  deleteRsvpActivity,
  rememberRepo,
}

// Map a firehose RSVP commit onto the store write, or null when it can't
// feed the log: no parseable status (parseRsvpStatus shares the liberal
// read the viewer path uses), or a subject outside the configured event
// collections (RSVPs can reference any record; only calendar events are
// ever indexed here).
export function toRsvpUpsert(
  did: string,
  rkey: string,
  record: Record<string, unknown>,
  collections: ReadonlySet<string>,
): RsvpActivityUpsert | null {
  const status = parseRsvpStatus(record.status)
  if (!status) return null
  const subject = record.subject
  const ref =
    isObject(subject) && typeof subject.uri === 'string'
      ? parseAtUri(subject.uri)
      : null
  if (!ref || !collections.has(ref.collection)) return null
  const createdAt = typeof record.createdAt === 'string' ? record.createdAt : ''
  return {
    actor: did,
    rkey,
    uri: atUri(ref.did, ref.collection, ref.rkey),
    status,
    createdAt,
  }
}

// Map a single jetstream message onto the event store: calendar-event
// creates/updates upsert the parsed record, deletes remove it, and the
// com.venuecms.event.extras sidecar maintains its own keys. Returns the store
// write to await, or null when the message needs no write. `collections`
// is injectable so tests don't depend on the env-derived module state.
export function applyCommit(
  msg: JetstreamMessage,
  writers: CommitWriters = storeWriters,
  collections: ReadonlySet<string> = COLLECTION_SET,
  cutoffMs = 0,
): Promise<void> | null {
  if (msg.kind !== 'commit') return null
  const c = msg.commit
  if (!c || !c.collection || !msg.did || !c.rkey) return null

  // Venue presence records flow through the same firehose, so the public
  // mirror self-heals: edits and deletes made from any atproto client land
  // here, and the claim-time write in submitVenueClaim is just the
  // read-your-writes fast path. Only the fixed self rkey is a presence.
  if (c.collection === VENUE_PROFILE_COLLECTION) {
    if (c.rkey !== VENUE_PROFILE_RKEY) return null
    writers.rememberRepo(msg.did)
    if (c.operation === 'delete') {
      return writers.deleteVenuePresence(msg.did)
    }
    if (c.operation === 'create' || c.operation === 'update') {
      return writers.setVenuePresence(msg.did, JSON.stringify(c.record ?? {}))
    }
    return null
  }

  // RSVPs feed the activity log only. The actor is a user, not an event
  // repo, so no rememberRepo: backfill walking RSVP-only repos would find
  // no events, and the log is news — the replay window is its backfill.
  if (c.collection === RSVP_COLLECTION) {
    if (c.operation === 'delete') {
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    if (c.operation !== 'create' && c.operation !== 'update') return null
    const rsvp = toRsvpUpsert(msg.did, c.rkey, c.record ?? {}, collections)
    if (!rsvp) {
      // A record this parse can't use still expresses the actor's latest
      // intent — an update retargeted off an event, or a status token from
      // a newer lexicon. Clear whatever the old version put in the log
      // rather than leaving a stale "going" item; with nothing stored this
      // is a no-op.
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    return writers.upsertRsvpActivity(rsvp)
  }

  const isExtras = c.collection === EXTRAS_COLLECTION
  if (!isExtras && !collections.has(c.collection)) return null

  // Discover the repo so later runs backfill its full history directly via
  // listRecords — the firehose only carries this commit once, and drops it
  // after ~24h, but the repo keeps publishing.
  writers.rememberRepo(msg.did)
  const record = c.record ?? {}

  if (isExtras) {
    // Sidecar record carrying artists for a calendar event. Deletes have no
    // record body, so they fall back to the same-rkey correlation — one
    // candidate per configured event collection, since a commit carries no
    // way to tell which collection the target event lives in. Writes apply
    // to every candidate: extras live in their own keys and only surface
    // when joined to an actual event at read time, so the non-matching
    // candidates are inert, and applying all keeps the dispatch synchronous
    // (no store read) and order-independent with the event's own commit.
    //
    // Narrowing to the one indexed candidate would need a store read, which
    // cannot work here: the firehose delivers no ordering guarantee between a
    // sidecar and the event it describes, so a sidecar arriving first would
    // find nothing indexed and be dropped. The cost of the fan-out is one
    // orphan extras key per sidecar per extra configured collection (two by
    // default, so at most one) — removeIndexed only reclaims the key of an
    // indexed URI, so a candidate that never becomes an event is never
    // collected. Bounded by sidecar count, inert at read time, and the price
    // of not losing early-arriving artists. Unlike here, the backfill walks a
    // whole repo at once and so can narrow against its ingested set.
    const targets = extrasTargetUris(msg.did, c.rkey, record, [...collections])
    if (c.operation === 'delete') {
      return Promise.all(targets.map((t) => writers.deleteExtras(t))).then(
        () => undefined,
      )
    }
    if (c.operation === 'create' || c.operation === 'update') {
      const artists = toArtists(record.artists)
      return Promise.all(
        targets.map((t) => writers.upsertExtras(t, artists)),
      ).then(() => undefined)
    }
    return null
  }

  const uri = atUri(msg.did, c.collection, c.rkey)
  if (c.operation === 'delete') {
    return writers.deleteEvent(uri)
  }
  if (c.operation !== 'create' && c.operation !== 'update') return null
  const event = toEvent(c.collection, msg.did, c.rkey, c.cid, record)
  if (!event) return null
  // Same ingest horizon as the backfill: a replayed commit is recent, but the
  // event it carries can be dated years back and must not bypass the cap.
  if (withinIngestHorizon(event, cutoffMs)) {
    return writers.upsertEvent(event)
  }
  if (c.operation === 'update') {
    // An update that moved an indexed event behind the cutoff (date
    // correction, re-dated old copy) must converge: keeping the stale
    // indexed version would serve a wrong future-dated event until trim
    // ages its score out. Evict instead of silently skipping. Gated-out
    // *creates* are skipped without eviction — a historical replay walks
    // a record's early versions in order, and deleting on an old
    // out-of-horizon create would clobber the newer in-horizon version
    // the backfill has already indexed, hours before the replay reaches
    // the correcting update.
    return writers.deleteEvent(uri)
  }
  return null
}

// Bounded first-paint sweep for a cold store, so the first page view shows
// network events even where the cron has never run (e.g. preview deploys).
// Seeds sort into the head of the batch, so no separate seeds pass is needed.
// The batch caps repo count; the budget caps wall-clock — a cold view must
// render after COLD_SWEEP_BUDGET_MS even if a PDS crawls or the view joined
// an in-flight full sweep, which keeps running in the background.
const COLD_BACKFILL_BATCH = envNumber(process.env.COLD_BACKFILL_BATCH, 12)
const COLD_SWEEP_BUDGET_MS = envNumber(process.env.COLD_SWEEP_BUDGET_MS, 8_000)

async function awaitWithBudget(
  promise: Promise<unknown>,
  budgetMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs)
  })
  try {
    await Promise.race([promise.catch(() => undefined), expired])
  } finally {
    clearTimeout(timer)
  }
}

function buildUrl(cursorUs: number): string {
  const params = [
    ...COLLECTIONS,
    EXTRAS_COLLECTION,
    VENUE_PROFILE_COLLECTION,
    RSVP_COLLECTION,
  ]
    .map((c) => `wantedCollections=${encodeURIComponent(c)}`)
    .join('&')
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`
}

async function runReplay(): Promise<void> {
  const cursorMsRaw = await getMeta('lastReplayEnd')
  const parsed = cursorMsRaw ? Number(cursorMsRaw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  // One clock reading drives both the replay cursor and the ingest horizon,
  // so the two windows describe the same instant.
  const nowMs = Date.now()
  const cursorMs = computeReplayCursorMs(
    storedMs,
    nowMs,
    HISTORY_DAYS,
    MAX_LOOKBACK_DAYS,
  )
  const cursor = cursorMs * 1000
  const url = buildUrl(cursor)
  // Same ingest horizon as the backfill: a replayed commit is recent, but the
  // event it carries can be dated years back and must not bypass the cap.
  const cutoffMs = ingestCutoffMs(nowMs)

  await new Promise<void>((resolve) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      resolve()
      return
    }

    let lastMessageAt = Date.now()
    let latestTimeUs = 0
    const pending: Promise<unknown>[] = []
    const stop = async (record = true) => {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      try {
        await Promise.allSettled(pending)
      } catch {
        /* ignore */
      }
      if (record) {
        const endMs =
          latestTimeUs > 0 ? Math.floor(latestTimeUs / 1000) : Date.now()
        await setMeta('lastReplayEnd', String(endMs))
        await setMeta('lastRefreshedAt', String(Date.now()))
      }
      resolve()
    }

    const hardTimer = setTimeout(() => void stop(true), REPLAY_MS)
    const idleTimer = setInterval(() => {
      if (Date.now() - lastMessageAt > IDLE_MS) {
        clearInterval(idleTimer)
        clearTimeout(hardTimer)
        void stop(true)
      }
    }, 1000)

    ws.on('error', () => {
      clearInterval(idleTimer)
      clearTimeout(hardTimer)
      void stop(false)
    })
    ws.on('close', () => {
      clearInterval(idleTimer)
      clearTimeout(hardTimer)
      void stop(false)
    })
    ws.on('message', (buf) => {
      lastMessageAt = Date.now()
      let msg: JetstreamMessage
      try {
        msg = JSON.parse(buf.toString())
      } catch {
        return
      }
      if (typeof msg.time_us === 'number') latestTimeUs = msg.time_us
      const write = applyCommit(msg, storeWriters, COLLECTION_SET, cutoffMs)
      if (write) pending.push(write.catch(() => undefined))
    })
  })
}

// A replay promise can outlive the invocation that created it: the guard lives
// on globalThis, and a serverless function frozen mid-replay leaves behind a
// promise that will never settle in the next invocation that finds it. Since
// the trim and the cron's own response now await this, an unchecked handoff
// would hang them forever — hence the staleness check `startedAt` exists for.
// The window is the replay's own hard cap plus margin, so a genuinely running
// replay is always joined rather than duplicated.
const REPLAY_STALE_MS = REPLAY_MS * 2

export function canJoinReplay(
  startedAt: number | null,
  nowMs: number,
  staleMs: number = REPLAY_STALE_MS,
): boolean {
  return startedAt !== null && nowMs - startedAt < staleMs
}

function replay(nowMs: number = Date.now()): Promise<void> {
  const existing = getInflight()
  if (existing && canJoinReplay(existing.startedAt, nowMs)) {
    // Joined, but never awaited unbounded: the staleness check only rules out
    // a promise that was *registered* long ago, not one registered moments ago
    // by an invocation that then froze. Capping the join at the replay's own
    // deadline means the sweep and the trim still run — the pipeline degrades
    // to "no new firehose data this tick" instead of burning the whole run.
    const remaining = existing.startedAt + REPLAY_STALE_MS - nowMs
    return awaitWithBudget(existing.promise, Math.max(1, remaining))
  }
  // Clear the slot only if it still holds *this* replay. A superseded one can
  // settle long after its successor registered, and a blind reset would erase
  // the live entry — letting a third replay start alongside it, and letting a
  // walk overlap a replay that ingestThenTrim believes has finished.
  const promise: Promise<void> = runReplay().finally(() => {
    if (getInflight()?.promise === promise) setInflight(null)
  })
  setInflight({ promise, startedAt: nowMs })
  return promise
}

// Replay, then backfill, then trim — strictly ordered, and each step matters.
//
// The replay cannot overlap the backfill: it applies historical commits in
// order and is cut off by a hard timer mid-history, so for any record edited
// after that cutoff it writes an *older* version than the listRecords walk
// reads. Sequencing the walk last makes it authoritative. Overlapping them
// makes the winner arbitrary, and the rev-skip then stamps the repo as fully
// covered — so unlike before the skip existed, a stale payload would never
// heal on a later resync. The replay is the cheap half of the cron anyway
// (~55s mostly idle on a socket); correctness is worth the wall-clock.
//
// The trim cannot overlap either writer: its capacity pass clears the evicted
// repos' cached revs, and a sweep worker finishing afterwards re-stamps the
// rev it just cleared from a pre-trim snapshot, resurrecting a "fully
// covered" claim over events the trim dropped. Its age pass is unsafe in the
// other direction too, acting on a pre-upsert read of events a concurrent
// walk may have just corrected.
//
// A failing stage never aborts the ones after it — a dead socket must not
// cost the cron its listRecords sweep — but each failure is reported back so
// callers (the cron endpoint) can surface a broken pipeline instead of
// answering ok.
//
// The collaborators are injectable so the ordering is testable without a
// live socket.
export type IngestFailures = {
  replay?: string
  backfill?: string
  trim?: string
  feedIndex?: string
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function ingestThenTrim(
  backfillFn: () => Promise<void>,
  replayFn: () => Promise<void> = replay,
  trimFn: () => Promise<void> = trimStore,
  feedIndexFn: () => Promise<number> = rebuildFeedIndex,
): Promise<IngestFailures> {
  const failed: IngestFailures = {}
  await replayFn().catch((err: unknown) => {
    failed.replay = reason(err)
  })
  await backfillFn().catch((err: unknown) => {
    failed.backfill = reason(err)
  })
  await trimFn().catch((err: unknown) => {
    failed.trim = reason(err)
  })
  // Last, and inside the lease: the feed-order index is derived from the
  // event payloads, so backfilling it has to see the state the writers and
  // the trim leave behind — a pass that ran first would re-index members the
  // trim then evicts, and one that ran outside the lease could race a
  // concurrent removal. It is a no-op once the index is whole (every write
  // maintains it inline), so this costs nothing on a steady-state run.
  await feedIndexFn().catch((err: unknown) => {
    failed.feedIndex = reason(err)
  })
  return failed
}

// Canonical feed order, shared with keyset pagination (see page.ts): one
// `now` per sort so an event can't straddle the upcoming/past boundary
// mid-sort. Callers that paginate afterwards must pass the same nowMs to
// paginateEvents, or the cursor keys are derived under a different clock
// than the order they walk.
function sortForFeed(events: VenueEvent[], nowMs = Date.now()): VenueEvent[] {
  return events.sort((a, b) => compareEventsForFeed(a, b, nowMs))
}

// Collaborators of the page-driven refresh, injectable so the decision is
// testable without a live jetstream socket.
export type RefreshDeps = {
  getMetaFn?: typeof getMeta
  setMetaFn?: typeof setMeta
  countEventsFn?: typeof countEvents
  leaseHeldFn?: typeof isIngestLeaseHeld
  backfillFn?: (batchSize?: number) => Promise<void>
  nowMs?: number
}

// Ingestion is the cron's job (/api/cron/replay, the only route with a 300s
// maxDuration). A page render gets the platform default — roughly 15s — which
// is not enough for a ~55s replay, so a page must never start one: the
// function would die mid-socket having done partial, out-of-order writes, and
// with the rev-skip in place an out-of-order write is pinned rather than
// healed on the next resync.
//
// What a page still does is the cold-store first paint: a *bounded*
// listRecords sweep, at most once per REFRESH_MS, so a deploy with no cron
// history renders a populated feed instead of an empty one. That is safe where
// a replay is not — the walk writes each repo's authoritative current state,
// so two overlapping walks converge, and being cut off early just leaves work
// for the next trigger. It is skipped while the cron holds the ingest lease,
// because a walk landing inside the cron's replay window would be overwritten
// by that replay's older record versions.
export async function ensureFresh(deps: RefreshDeps = {}): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  const writeMeta = deps.setMetaFn ?? setMeta
  const count = deps.countEventsFn ?? countEvents
  const leaseHeld = deps.leaseHeldFn ?? isIngestLeaseHeld
  const backfill = deps.backfillFn ?? runBackfill
  const nowMs = deps.nowMs ?? Date.now()

  const lastRefreshedRaw = await readMeta('lastRefreshedAt')
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0
  // Nothing to do, and nothing to measure: the coldness probe below is a round
  // trip of its own, so it stays behind this gate — the fresh case is every
  // SSR render in steady state.
  if (nowMs - lastRefreshed <= REFRESH_MS) return

  // Only an *empty* store pays this inline. The sweep blocks the render, so
  // running it for a warm-but-stale store would put its budget on the TTFB of
  // every SSR path that outlived the refresh window (getAllEvents,
  // searchStoredEvents, getEventsByDid) in exchange for a batch of repos the
  // cron is already sweeping. An empty feed is worth 8s; a populated one is
  // not. The cost: an environment where the cron never runs stops advancing
  // once this batch lands, and has to be driven by hitting /api/cron/replay.
  if ((await count()) !== 0) return
  if (await leaseHeld().catch(() => true)) return

  // Stamp before sweeping, not after: this is the rate limit on re-paying the
  // budget, and a sweep that fails or gets cut off must not let the next view
  // pay it again immediately.
  await writeMeta('lastRefreshedAt', String(nowMs)).catch(() => undefined)
  await awaitWithBudget(backfill(COLD_BACKFILL_BATCH), COLD_SWEEP_BUDGET_MS)
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadAllEvents()
  return sortForFeed(events)
}

// Store-side narrowing (text prefix index / tag set) in canonical feed order;
// residual filters still run in filterEvents. No freshness check — see
// storedFeedPage, whose caller owns that for both paths.
export async function sortedStoredEvents(
  filters: EventFilters,
  nowMs?: number,
): Promise<VenueEvent[]> {
  const events = await searchEvents(filters)
  return sortForFeed(events, nowMs)
}

// One repo's events with the same freshness guarantee — the venue page and
// the follow gate must not haul the full index out to answer a per-DID
// question (see loadEventsByDid).
export async function getEventsByDid(did: string): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadEventsByDid(did)
  return sortForFeed(events)
}

export async function forceReplay(): Promise<{
  ok: boolean
  ranMs: number
  cursorMs: number | null
  eventCount: number
  collections: string[]
  failed?: IngestFailures
  skipped?: string
}> {
  const started = Date.now()
  // Hold the pipeline lease for the whole run: a pipeline that outlives its
  // own invocation would otherwise be overlapped by the next tick. Standing
  // down because another run owns it is a normal outcome, not a failure (ok
  // stays true), but it is reported so the cron log distinguishes it from a
  // run that actually ingested. A lease the store could not answer for is
  // *not* treated as held — that would turn a redis outage into a silent,
  // permanent stand-down; the run proceeds and its real failures surface.
  if ((await acquireIngestLease(INGEST_LEASE_MS)) === 'held') {
    return {
      ok: true,
      skipped: 'ingest-in-progress',
      ranMs: Date.now() - started,
      cursorMs: null,
      eventCount: await countEvents().catch(() => 0),
      collections: [...COLLECTIONS, EXTRAS_COLLECTION],
    }
  }
  // Stamp the freshness window now that this run owns the pipeline, so a page
  // render doesn't pay a cold first-paint sweep underneath it (the stamp
  // otherwise only lands when the replay ends).
  await setMeta('lastRefreshedAt', String(started)).catch(() => undefined)
  // Firehose replay tracks the live edge and discovers repos; the direct
  // listRecords backfill guarantees each known repo's full history is present
  // regardless of firehose timing/retention. The two are independent — the
  // backfill's due-selection reads the known-repo set up front, so repos the
  // replay discovers wait for the next cron tick either way. The order is
  // load-bearing (see ingestThenTrim): the walk must land after the replay.
  const failed = await ingestThenTrim(() => runBackfill())
  // Hand the lease back immediately rather than letting the TTL run: a run
  // that finishes in 70s must not make the next tick stand down for the
  // remaining 230s.
  await releaseIngestLease()
  const cursor = await getMeta('lastReplayEnd')
  const anyFailed = Object.keys(failed).length > 0
  return {
    ok: !anyFailed,
    ranMs: Date.now() - started,
    cursorMs: cursor ? Number(cursor) : null,
    eventCount: await countEvents(),
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
    ...(anyFailed ? { failed } : {}),
  }
}

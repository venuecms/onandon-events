import '@tanstack/react-start/server-only'
import WebSocket from 'ws'
import type { EventFilters, VenueEvent } from './types'
import {
  DAY_MS,
  EXTRAS_COLLECTION,
  atUri,
  envNumber,
  eventCollections,
  extrasTargetUri,
  ingestCutoffMs,
  toArtists,
  toEvent,
  withinIngestHorizon,
} from './parse'
import { backfillDueRepos, registerSeedDids } from './backfill'
import { discoverReposIfDue } from './discovery'
import { compareEventsForFeed } from './page'
import {
  addKnownRepo,
  countEvents,
  deleteEvent,
  deleteExtras,
  deleteVenuePresence,
  getMeta,
  loadAllEvents,
  loadEventsByDid,
  loadEventsByTag,
  searchEvents,
  setMeta,
  setVenuePresence,
  trimStore,
  upsertEvent,
  upsertExtras,
} from './store'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '#/lib/venues/types'

const COLLECTIONS = eventCollections()
const COLLECTION_SET = new Set(COLLECTIONS)
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? 'jetstream2.us-east.bsky.network'
const HISTORY_DAYS = envNumber(process.env.JETSTREAM_HISTORY_DAYS, 30)
const MAX_LOOKBACK_DAYS = envNumber(process.env.JETSTREAM_MAX_LOOKBACK_DAYS, 30)
const REPLAY_MS = envNumber(process.env.JETSTREAM_REPLAY_MS, 55_000)
const IDLE_MS = envNumber(process.env.JETSTREAM_IDLE_MS, 20_000)
const REFRESH_MS = envNumber(process.env.JETSTREAM_REFRESH_MS, 60_000)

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
const backfillInflight = new Map<string, Promise<void>>()
function singleFlightBackfill(
  scope: string,
  run: () => Promise<void>,
): Promise<void> {
  const existing = backfillInflight.get(scope)
  if (existing) return existing
  const promise = run().finally(() => backfillInflight.delete(scope))
  backfillInflight.set(scope, promise)
  return promise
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
  rememberRepo: (did: string) => void
}

const storeWriters: CommitWriters = {
  upsertEvent,
  deleteEvent,
  upsertExtras,
  deleteExtras,
  setVenuePresence,
  deleteVenuePresence,
  rememberRepo,
}

// Map a single jetstream message onto the event store: calendar-event
// creates/updates upsert the parsed record, deletes remove it, and the
// com.venuecms.event.extras sidecar maintains its own keys. Returns the store
// write to await, or null when the message needs no write. `eventCollections`
// is injectable so tests don't depend on the env-derived module state.
export function applyCommit(
  msg: JetstreamMessage,
  writers: CommitWriters = storeWriters,
  eventCollections: ReadonlySet<string> = COLLECTION_SET,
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

  const isExtras = c.collection === EXTRAS_COLLECTION
  if (!isExtras && !eventCollections.has(c.collection)) return null

  // Discover the repo so later runs backfill its full history directly via
  // listRecords — the firehose only carries this commit once, and drops it
  // after ~24h, but the repo keeps publishing.
  writers.rememberRepo(msg.did)
  const record = c.record ?? {}

  if (isExtras) {
    // Sidecar record carrying artists for a calendar event. Deletes have
    // no record body, so they fall back to the same-rkey correlation.
    const target = extrasTargetUri(msg.did, c.rkey, record)
    if (c.operation === 'delete') {
      return writers.deleteExtras(target)
    }
    if (c.operation === 'create' || c.operation === 'update') {
      return writers.upsertExtras(target, toArtists(record.artists))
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
  const params = [...COLLECTIONS, EXTRAS_COLLECTION, VENUE_PROFILE_COLLECTION]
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

  await trimStore().catch(() => undefined)
}

function replay(): Promise<void> {
  const existing = getInflight()
  if (existing) return existing.promise
  const promise = runReplay().finally(() => setInflight(null))
  setInflight({ promise, startedAt: Date.now() })
  return promise
}

// Canonical feed order, shared with keyset pagination (see page.ts): one
// `now` per sort so an event can't straddle the upcoming/past boundary
// mid-sort. Callers that paginate afterwards must pass the same nowMs to
// paginateEvents, or the cursor keys are derived under a different clock
// than the order they walk.
function sortForFeed(events: VenueEvent[], nowMs = Date.now()): VenueEvent[] {
  return events.sort((a, b) => compareEventsForFeed(a, b, nowMs))
}

async function ensureFresh(): Promise<void> {
  const lastRefreshedRaw = await getMeta('lastRefreshedAt')
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0
  // zCard-only coldness probe: loading the full index here would move the
  // entire dataset over the wire twice per request (again in loadAllEvents).
  const cold = (await countEvents()) === 0
  const stale = Date.now() - lastRefreshed > REFRESH_MS
  // A cold store only triggers the blocking first-paint sweep when it is
  // also stale: with the ingest horizon a store can be legitimately empty
  // after a successful sweep, and re-paying the budgeted sweep on every
  // page view would turn that steady state into a request-amplification
  // loop with worst-case TTFB on each view.
  if (cold && stale) {
    // Budgeted first-paint sweep, then the firehose replay and the full
    // backlog drain in the background.
    await awaitWithBudget(
      runBackfill(COLD_BACKFILL_BATCH),
      COLD_SWEEP_BUDGET_MS,
    )
    replay().catch(() => undefined)
    runBackfill().catch(() => undefined)
  } else if (stale) {
    replay().catch(() => undefined)
    runBackfill().catch(() => undefined)
  }
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadAllEvents()
  return sortForFeed(events)
}

// Store-side narrowing (text prefix index / tag set) with the same freshness
// guarantee as getAllEvents; residual filters still run in filterEvents.
export async function searchStoredEvents(
  filters: EventFilters,
  nowMs?: number,
): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await searchEvents(filters)
  return sortForFeed(events, nowMs)
}

export async function getEventsByTag(tag: string): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadEventsByTag(tag)
  return sortForFeed(events)
}

// One repo's events with the same freshness guarantee — the venue page and
// the follow gate must not haul the full index out to answer a per-DID
// question (see loadEventsByDid).
export async function getEventsByDid(did: string): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadEventsByDid(did)
  return sortForFeed(events)
}

export async function addLocalEvent(event: VenueEvent): Promise<void> {
  await upsertEvent(event)
}

export async function forceReplay(): Promise<{
  ranMs: number
  cursorMs: number | null
  eventCount: number
  collections: string[]
}> {
  const started = Date.now()
  // Firehose replay tracks the live edge and discovers repos; the direct
  // listRecords backfill guarantees each known repo's full history is present
  // regardless of firehose timing/retention.
  await replay()
  await runBackfill()
  const cursor = await getMeta('lastReplayEnd')
  return {
    ranMs: Date.now() - started,
    cursorMs: cursor ? Number(cursor) : null,
    eventCount: await countEvents(),
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
  }
}

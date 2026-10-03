import WebSocket from 'ws'
import type { EventFilters, VenueEvent } from './types'
import {
  EXTRAS_COLLECTION,
  atUri,
  eventCollections,
  extrasTargetUri,
  toArtists,
  toEvent,
} from './parse'
import { backfillAllRepos, backfillSeeds, registerSeedDids } from './backfill'
import {
  addKnownRepo,
  countEvents,
  deleteEvent,
  deleteExtras,
  getMeta,
  loadAllEvents,
  loadEventsByTag,
  searchEvents,
  setMeta,
  trimStore,
  upsertEvent,
  upsertExtras,
} from './store'

const COLLECTIONS = eventCollections()
const COLLECTION_SET = new Set(COLLECTIONS)
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? 'jetstream2.us-east.bsky.network'
const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_DAYS = Number(process.env.JETSTREAM_HISTORY_DAYS ?? 30)
const MAX_LOOKBACK_DAYS = Number(process.env.JETSTREAM_MAX_LOOKBACK_DAYS ?? 30)
const REPLAY_MS = Number(process.env.JETSTREAM_REPLAY_MS ?? 55_000)
const IDLE_MS = Number(process.env.JETSTREAM_IDLE_MS ?? 20_000)
const REFRESH_MS = Number(process.env.JETSTREAM_REFRESH_MS ?? 60_000)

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
// replay). `seeds` is bounded and safe to await inline on a cold page load;
// `all` also sweeps every firehose-discovered repo and belongs on the cron.
function runBackfill(scope: 'seeds' | 'all'): Promise<void> {
  return singleFlightBackfill(scope, async () => {
    await registerSeedDids().catch(() => undefined)
    if (scope === 'all') {
      await backfillAllRepos().catch(() => undefined)
    } else {
      await backfillSeeds().catch(() => undefined)
    }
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
  rememberRepo: (did: string) => void
}

const storeWriters: CommitWriters = {
  upsertEvent,
  deleteEvent,
  upsertExtras,
  deleteExtras,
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
): Promise<void> | null {
  if (msg.kind !== 'commit') return null
  const c = msg.commit
  if (!c || !c.collection || !msg.did || !c.rkey) return null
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
  return writers.upsertEvent(event)
}

function buildUrl(cursorUs: number): string {
  const params = [...COLLECTIONS, EXTRAS_COLLECTION]
    .map((c) => `wantedCollections=${encodeURIComponent(c)}`)
    .join('&')
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`
}

async function runReplay(): Promise<void> {
  const cursorMsRaw = await getMeta('lastReplayEnd')
  const parsed = cursorMsRaw ? Number(cursorMsRaw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  const cursorMs = computeReplayCursorMs(
    storedMs,
    Date.now(),
    HISTORY_DAYS,
    MAX_LOOKBACK_DAYS,
  )
  const cursor = cursorMs * 1000
  const url = buildUrl(cursor)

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
      const write = applyCommit(msg)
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

function sortByStart(a: VenueEvent, b: VenueEvent) {
  const now = Date.now()
  const at = a.startsAt
    ? new Date(a.startsAt).getTime()
    : Number.POSITIVE_INFINITY
  const bt = b.startsAt
    ? new Date(b.startsAt).getTime()
    : Number.POSITIVE_INFINITY
  const aUpcoming = at >= now
  const bUpcoming = bt >= now
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1
  return at - bt
}

async function ensureFresh(): Promise<void> {
  const lastRefreshedRaw = await getMeta('lastRefreshedAt')
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0
  // zCard-only coldness probe: loading the full index here would move the
  // entire dataset over the wire twice per request (again in loadAllEvents).
  const cold = (await countEvents()) === 0
  const stale = Date.now() - lastRefreshed > REFRESH_MS
  if (cold) {
    // Seed backfill first: bounded, fast, and deterministic, so the page has
    // data even where the cron never runs (e.g. preview deploys) or the firehose
    // has already aged out the records. The firehose replay and the full
    // known-repo backfill then run in the background.
    await runBackfill('seeds')
    replay().catch(() => undefined)
    runBackfill('all').catch(() => undefined)
  } else if (stale) {
    replay().catch(() => undefined)
    runBackfill('all').catch(() => undefined)
  }
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadAllEvents()
  return events.sort(sortByStart)
}

// Store-side narrowing (text prefix index / tag set) with the same freshness
// guarantee as getAllEvents; residual filters still run in filterEvents.
export async function searchStoredEvents(
  filters: EventFilters,
): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await searchEvents(filters)
  return events.sort(sortByStart)
}

export async function getEventsByTag(tag: string): Promise<VenueEvent[]> {
  await ensureFresh()
  const events = await loadEventsByTag(tag)
  return events.sort(sortByStart)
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
  await runBackfill('all')
  const cursor = await getMeta('lastReplayEnd')
  const events = await loadAllEvents()
  return {
    ranMs: Date.now() - started,
    cursorMs: cursor ? Number(cursor) : null,
    eventCount: events.length,
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
  }
}

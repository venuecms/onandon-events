import WebSocket from 'ws'
import { jetstreamHost, knob } from '../config.ts'
import {
  DAY_MS,
  EXTRAS_COLLECTION,
  atUri,
  eventCollections,
  extrasTarget,
  ingestCutoffMs,
  parseAtUri,
  toEvent,
  toExtras,
  withinIngestHorizon,
} from './parse.ts'
import { backfillDueRepos, registerSeedDids } from './backfill.ts'
import { discoverReposIfDue } from './discovery.ts'
import {
  acquireIngestLease,
  addKnownRepo,
  countEvents,
  deleteEvent,
  deleteExtras,
  deletePostActivities,
  deletePostActivity,
  deleteRsvpActivity,
  deleteVenuePresence,
  getMeta,
  isIngestLeaseHeld,
  loadEventUrisByDids,
  loadSocialActivity,
  loadVenueEventsPage,
  releaseIngestLease,
  setMeta,
  setVenuePresence,
  trimStore,
  upsertEvent,
  upsertExtras,
  upsertPostActivity,
  upsertRsvpActivity,
} from './store.ts'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '../venues/types.ts'
import { RSVP_COLLECTION } from '../rsvp/types.ts'
import { parseRsvpStatus } from '../rsvp/rsvp.ts'
import { POST_COLLECTION } from '../posts/types.ts'
import { quotedEventPost } from '../posts/embed.ts'
import { isObject } from '../utils.ts'
import type { PostRef, RsvpActivityUpsert, VenueEventsPage } from './store.ts'

const COLLECTIONS = eventCollections()
const COLLECTION_SET = new Set(COLLECTIONS)
const JETSTREAM_HOST = jetstreamHost()
const HISTORY_DAYS = knob('jetstreamHistoryDays')
const MAX_LOOKBACK_DAYS = knob('jetstreamMaxLookbackDays')
const REPLAY_MS = knob('jetstreamReplayMs')
const IDLE_MS = knob('jetstreamIdleMs')
// Under the route's 300s maxDuration, which would kill the trim and status report too.
const SWEEP_DEADLINE_MS = knob('backfillSweepDeadlineMs')
// Posts get their own budget and cursor so the firehose's biggest collection can't
// starve event history. Minutes of lookback: posts have no listRecords backfill.
const POST_REPLAY_MS = knob('postReplayMs')
const POST_LOOKBACK_MIN = knob('postLookbackMin')
const REFRESH_MS = knob('jetstreamRefreshMs')
// Must cover a whole run (maxDuration 300) without outlasting the cron interval (*/5).
const INGEST_LEASE_MS = knob('ingestLeaseMs')

type Replay = { promise: Promise<void>; startedAt: number }
const replayKey = '__venue_events_replay__'
type G = typeof globalThis & Record<string, Replay | undefined>
function getInflight(): Replay | null {
  return (globalThis as G)[replayKey] ?? null
}
function setInflight(r: Replay | null) {
  ;(globalThis as G)[replayKey] = r ?? undefined
}

// Jetstream throttles historical replay, so an unbounded gap never reaches the live edge.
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

// So a busy repo doesn't issue a redis write on every commit.
const registeredRepos = new Set<string>()
function rememberRepo(did: string) {
  if (registeredRepos.has(did)) return
  registeredRepos.add(did)
  void addKnownRepo(did).catch(() => undefined)
}

// Module-scoped, so a sweep frozen at the end of its invocation never settles.
const backfillInflight = new Map<
  string,
  { promise: Promise<void>; startedAt: number }
>()
const BACKFILL_STALE_MS = knob('backfillStaleMs')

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

// One key for every sweep: two concurrent sweeps would re-pull the same stalest slice.
function runBackfill(batchSize?: number, deadlineMs?: number): Promise<void> {
  return singleFlightBackfill('all', async () => {
    await registerSeedDids().catch(() => undefined)
    await discoverReposIfDue({ deadlineMs })
    await backfillDueRepos({ batchSize, deadlineMs }).catch(() => undefined)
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

export type CommitWriters = {
  upsertEvent: typeof upsertEvent
  deleteEvent: typeof deleteEvent
  upsertExtras: typeof upsertExtras
  deleteExtras: typeof deleteExtras
  setVenuePresence: typeof setVenuePresence
  deleteVenuePresence: typeof deleteVenuePresence
  upsertRsvpActivity: typeof upsertRsvpActivity
  deleteRsvpActivity: typeof deleteRsvpActivity
  upsertPostActivity: typeof upsertPostActivity
  deletePostActivity: typeof deletePostActivity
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
  upsertPostActivity,
  deletePostActivity,
  rememberRepo,
}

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

export function applyCommit(
  msg: JetstreamMessage,
  writers: CommitWriters = storeWriters,
  collections: ReadonlySet<string> = COLLECTION_SET,
  cutoffMs = 0,
): Promise<void> | null {
  if (msg.kind !== 'commit') return null
  const c = msg.commit
  if (!c || !c.collection || !msg.did || !c.rkey) return null

  // The mirror self-heals from the firehose; submitVenueClaim's write is only the
  // read-your-writes fast path.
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

  // An update whose edit dropped its quote must clear the stale item. No
  // rememberRepo: the actor is a user, not an event repo.
  if (c.collection === POST_COLLECTION) {
    if (c.operation === 'delete') {
      return writers.deletePostActivity(msg.did, c.rkey)
    }
    if (c.operation !== 'create' && c.operation !== 'update') return null
    const quoted = quotedEventPost(c.record ?? {}, collections)
    if (!quoted) {
      return c.operation === 'update'
        ? writers.deletePostActivity(msg.did, c.rkey)
        : null
    }
    return writers.upsertPostActivity({
      actor: msg.did,
      rkey: c.rkey,
      uri: quoted.eventUri,
      text: quoted.text,
      createdAt: quoted.createdAt,
    })
  }

  // No rememberRepo: backfilling an RSVP-only repo would find no events.
  if (c.collection === RSVP_COLLECTION) {
    if (c.operation === 'delete') {
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    if (c.operation !== 'create' && c.operation !== 'update') return null
    const rsvp = toRsvpUpsert(msg.did, c.rkey, c.record ?? {}, collections)
    if (!rsvp) {
      // An unparseable record is still the actor's latest intent: clear the stale one.
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    return writers.upsertRsvpActivity(rsvp)
  }

  const isExtras = c.collection === EXTRAS_COLLECTION
  if (!isExtras && !collections.has(c.collection)) return null

  // The firehose drops this commit after ~24h; backfill picks up the full history.
  writers.rememberRepo(msg.did)
  const record = c.record ?? {}

  if (isExtras) {
    // Deletes carry no body, so an `event` ref naming another (did, rkey) escapes its
    // own delete — a known trade for order-independent dispatch.
    const target = extrasTarget(msg.did, c.rkey, record)
    if (!target) return null
    if (c.operation === 'delete') {
      return writers.deleteExtras(target)
    }
    if (c.operation === 'create' || c.operation === 'update') {
      return writers.upsertExtras(target, toExtras(record, msg.did, target))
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
  // A recent commit can carry an event dated years back.
  if (withinIngestHorizon(event, cutoffMs)) {
    return writers.upsertEvent(event)
  }
  if (c.operation === 'update') {
    // An update that moved an indexed event behind the cutoff must evict it. Gated-out
    // creates are not evicted: a replay would clobber the newer in-horizon version.
    return writers.deleteEvent(uri)
  }
  return null
}

// A first page view on an environment the cron has never run still shows events.
const COLD_BACKFILL_BATCH = knob('coldBackfillBatch')
const COLD_SWEEP_BUDGET_MS = knob('coldSweepBudgetMs')

// For writes whose canonical PDS write has landed and will heal through ingest.
export async function awaitWithBudget(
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

function buildUrl(collections: string[], cursorUs: number): string {
  const params = collections
    .map((c) => `wantedCollections=${encodeURIComponent(c)}`)
    .join('&')
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`
}

// The cursor must advance past skipped messages too, or the next run re-streams them.
const TIME_US_RE = /"time_us"\s*:\s*(\d+)/

export function readTimeUs(text: string): number {
  const m = TIME_US_RE.exec(text)
  if (!m) return 0
  const t = Number(m[1])
  return Number.isFinite(t) ? t : 0
}

// Socket errors resolve without recording, so the window is replayed rather than skipped.
type SocketRun = {
  url: string
  budgetMs: number
  // The posts firehose never goes idle; reaching now is its only natural end.
  liveEdgeUs?: number
  // Parsing the whole network's posts would spend the budget on CPU.
  skipParse?: (text: string) => boolean
  apply: (msg: JetstreamMessage) => Promise<void> | null
  record: (endMs: number) => Promise<void>
}

export function runSocket(opts: SocketRun): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(opts.url)
    } catch {
      resolve()
      return
    }

    let lastMessageAt = Date.now()
    let latestTimeUs = 0
    // Single-fire: messages buffered behind the first finish(true) would re-fire it.
    // Set before any await, it also freezes `pending` for the drain.
    let stopped = false
    const pending: Promise<unknown>[] = []
    const stop = async (record: boolean) => {
      if (stopped) return
      stopped = true
      // Fired as `void stop(…)`: anything escaping leaves the run promise pending forever.
      try {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        // Recording past a failed write would skip that commit forever.
        const written = await Promise.all(pending)
        const lost = written.filter((ok) => !ok).length
        if (lost > 0) {
          throw new Error(`${lost} ingest write(s) failed; cursor not recorded`)
        }
        if (record) {
          const endMs =
            latestTimeUs > 0 ? Math.floor(latestTimeUs / 1000) : Date.now()
          await opts.record(endMs)
        }
        resolve()
      } catch (err) {
        reject(err instanceof Error ? err : new Error(reason(err)))
      }
    }

    const hardTimer = setTimeout(() => finish(true), opts.budgetMs)
    const idleTimer = setInterval(() => {
      if (Date.now() - lastMessageAt > IDLE_MS) finish(true)
    }, 1000)
    function finish(record: boolean) {
      clearInterval(idleTimer)
      clearTimeout(hardTimer)
      void stop(record)
    }

    ws.on('error', () => finish(false))
    ws.on('close', () => finish(false))
    ws.on('message', (buf) => {
      if (stopped) return
      lastMessageAt = Date.now()
      const text = buf.toString()
      if (opts.skipParse?.(text)) {
        const t = readTimeUs(text)
        if (t > latestTimeUs) latestTimeUs = t
      } else {
        let msg: JetstreamMessage
        try {
          msg = JSON.parse(text)
        } catch {
          return
        }
        // Monotonic: an out-of-order frame must not rewind the cursor.
        if (typeof msg.time_us === 'number' && msg.time_us > latestTimeUs) {
          latestTimeUs = msg.time_us
        }
        // Mapped immediately, or a rejection sits unhandled in `pending` until the drain.
        const write = opts.apply(msg)
        if (write)
          pending.push(
            write.then(
              () => true,
              () => false,
            ),
          )
      }
      if (opts.liveEdgeUs !== undefined && latestTimeUs >= opts.liveEdgeUs) {
        finish(true)
      }
    })
  })
}

async function runReplay(): Promise<void> {
  const cursorMsRaw = await getMeta('lastReplayEnd')
  const parsed = cursorMsRaw ? Number(cursorMsRaw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  // One clock reading for the cursor and the horizon, so both describe the same instant.
  const nowMs = Date.now()
  const cursorMs = computeReplayCursorMs(
    storedMs,
    nowMs,
    HISTORY_DAYS,
    MAX_LOOKBACK_DAYS,
  )
  const cutoffMs = ingestCutoffMs(nowMs)

  await runSocket({
    url: buildUrl(
      [
        ...COLLECTIONS,
        EXTRAS_COLLECTION,
        VENUE_PROFILE_COLLECTION,
        RSVP_COLLECTION,
      ],
      cursorMs * 1000,
    ),
    budgetMs: REPLAY_MS,
    apply: (msg) => applyCommit(msg, storeWriters, COLLECTION_SET, cutoffMs),
    record: async (endMs) => {
      await setMeta('lastReplayEnd', String(endMs))
      await setMeta('lastRefreshedAt', String(Date.now()))
    },
  })
}

// Keyed on the create marker so wire-format drift fails open: everything gets
// parsed rather than deletes dropped.
export function shouldSkipPostMessage(
  text: string,
  collections: Iterable<string> = COLLECTION_SET,
): boolean {
  if (!text.includes('"operation":"create"')) return false
  if (!text.includes('app.bsky.embed.record')) return true
  for (const c of collections) {
    if (text.includes(c)) return false
  }
  return true
}

// Deletes are collected and flushed before the cursor write: probing each inline
// would hold the pipeline past the socket budget.
async function runPostReplay(): Promise<void> {
  const raw = await getMeta('lastPostReplayEnd')
  const parsed = raw ? Number(raw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  const nowMs = Date.now()
  const floorMs = nowMs - POST_LOOKBACK_MIN * 60_000
  const cursorMs = Math.min(Math.max(storedMs ?? floorMs, floorMs), nowMs)
  const deletes: PostRef[] = []
  const writers: CommitWriters = {
    ...storeWriters,
    deletePostActivity: async (actor, rkey) => {
      deletes.push({ actor, rkey })
    },
    // Deferred deletes land after every upsert, so a later commit for the same record
    // must cancel its queued delete.
    upsertPostActivity: (input) => {
      for (let i = deletes.length - 1; i >= 0; i--) {
        if (
          deletes[i].actor === input.actor &&
          deletes[i].rkey === input.rkey
        ) {
          deletes.splice(i, 1)
        }
      }
      return storeWriters.upsertPostActivity(input)
    },
  }
  await runSocket({
    url: buildUrl([POST_COLLECTION], cursorMs * 1000),
    budgetMs: POST_REPLAY_MS,
    liveEdgeUs: nowMs * 1000,
    skipParse: shouldSkipPostMessage,
    // cutoffMs only gates the event branch, which post messages never reach.
    apply: (msg) => applyCommit(msg, writers, COLLECTION_SET, 0),
    record: async (endMs) => {
      await deletePostActivities(deletes)
      await setMeta('lastPostReplayEnd', String(endMs))
    },
  })
}

// globalThis-scoped, so a function frozen mid-replay leaves a promise that never settles.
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
    // Bounded: an invocation that froze moments after registering is still joinable.
    const remaining = existing.startedAt + REPLAY_STALE_MS - nowMs
    // Raced directly so a joined replay's failure is this caller's too.
    return Promise.race([
      existing.promise,
      awaitWithBudget(existing.promise, Math.max(1, remaining)),
    ])
  }
  // A superseded replay can settle after its successor registered.
  const promise: Promise<void> = runReplay().finally(() => {
    if (getInflight()?.promise === promise) setInflight(null)
  })
  setInflight({ promise, startedAt: nowMs })
  return promise
}

// Order is load-bearing: the replay writes older versions than the listRecords walk,
// which must run after it, and the trim clears what it evicts.
export type IngestFailures = {
  // The store refused writes and the run stood down.
  store?: string
  replay?: string
  postReplay?: string
  backfill?: string
  trim?: string
}

function reason(err: unknown): string {
  // Never '': downstream checks are by truthiness.
  const msg = err instanceof Error ? err.message : String(err)
  return msg || 'unknown-error'
}

// Hand-ordering .then(onSuccess, onFailure) invites a transposition that compiles.
function failureOf(p: Promise<unknown>): Promise<string | undefined> {
  return p.then(() => undefined, reason)
}

// Named, not positional: transposed legs would compile and reorder the pipeline.
export type IngestDeps = {
  replayFn?: () => Promise<void>
  postReplayFn?: () => Promise<void>
  trimFn?: () => Promise<void>
}

export async function ingestThenTrim(
  backfillFn: () => Promise<void>,
  deps: IngestDeps = {},
): Promise<IngestFailures> {
  const replayFn = deps.replayFn ?? replay
  const postReplayFn = deps.postReplayFn ?? runPostReplay
  const trimFn = deps.trimFn ?? trimStore
  const failed: IngestFailures = {}
  await replayFn().catch((err: unknown) => {
    failed.replay = reason(err)
  })
  await backfillFn().catch((err: unknown) => {
    failed.backfill = reason(err)
  })
  // After the backfill: a post upsert is gated on its quoted event existing, and a
  // dropped post gets no second chance.
  await postReplayFn().catch((err: unknown) => {
    failed.postReplay = reason(err)
  })
  // Last and inside the lease: it deletes, so it must see the writers' final state.
  await trimFn().catch((err: unknown) => {
    failed.trim = reason(err)
  })
  return failed
}

export type RefreshDeps = {
  getMetaFn?: typeof getMeta
  setMetaFn?: typeof setMeta
  countEventsFn?: typeof countEvents
  leaseHeldFn?: typeof isIngestLeaseHeld
  backfillFn?: (batchSize?: number, deadlineMs?: number) => Promise<void>
  nowMs?: number
  memo?: FreshnessMemo
}

// A page render must never start a replay (it would die mid-socket with partial,
// out-of-order writes); an empty store gets a bounded listRecords sweep instead.
// A memoized freshness verdict is safe: another instance only moves the stamp forward.
export type FreshnessMemo = { freshUntilMs: number }

const FRESHNESS_MEMO: FreshnessMemo = { freshUntilMs: 0 }

export async function ensureFresh(deps: RefreshDeps = {}): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  const writeMeta = deps.setMetaFn ?? setMeta
  const count = deps.countEventsFn ?? countEvents
  const leaseHeld = deps.leaseHeldFn ?? isIngestLeaseHeld
  const backfill = deps.backfillFn ?? runBackfill
  const nowMs = deps.nowMs ?? Date.now()
  const memo = deps.memo ?? FRESHNESS_MEMO

  if (nowMs < memo.freshUntilMs) return
  const lastRefreshedRaw = await readMeta('lastRefreshedAt')
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0
  // Ahead of the count: that probe is a round trip of its own.
  if (nowMs - lastRefreshed <= REFRESH_MS) {
    // Clamped: the stamp comes from another machine's clock.
    memo.freshUntilMs = Math.min(lastRefreshed, nowMs) + REFRESH_MS
    return
  }

  // Only an empty store pays the sweep inline, since it blocks the render.
  if ((await count()) !== 0) return
  if (await leaseHeld().catch(() => true)) return

  // Stamped before sweeping: this is the rate limit on re-paying the budget.
  await writeMeta('lastRefreshedAt', String(nowMs))
    .then(() => {
      memo.freshUntilMs = nowMs + REFRESH_MS
    })
    .catch(() => undefined)
  // Date.now(), not nowMs: the sweep compares against the real clock.
  await awaitWithBudget(
    backfill(COLD_BACKFILL_BATCH, Date.now() + COLD_SWEEP_BUDGET_MS),
    COLD_SWEEP_BUDGET_MS,
  )
}

// Not in store.ts: the store must stay importable without this module.
export async function freshSocialActivity(): Promise<
  Awaited<ReturnType<typeof loadSocialActivity>>
> {
  await ensureFresh()
  return loadSocialActivity()
}

export async function getEventUrisByDid(
  did: string,
  opts: { limit?: number } = {},
): Promise<string[]> {
  await ensureFresh()
  const byDid = await loadEventUrisByDids([did], { perDidLimit: opts.limit })
  return byDid.get(did) ?? []
}

export async function getVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage> {
  await ensureFresh()
  return loadVenueEventsPage(did, opts, nowMs)
}

export type ForceReplayDeps = IngestDeps & {
  // Derived, not re-declared: a deadline-only signature would let runBackfill
  // typecheck via bivariance and feed the deadline into batchSize.
  backfillFn?: RefreshDeps['backfillFn']
  // Must hit the store the pipeline writes into, so an outage fails preflight.
  setMetaFn?: typeof setMeta
}

export type ForceReplayResult = {
  ok: boolean
  ranMs: number
  cursorMs: number | null
  eventCount: number
  collections: string[]
  failed?: IngestFailures
  skipped?: string
  // The write probe failed but the trim freed enough to retry.
  healed?: string
}

export async function forceReplay(
  deps: ForceReplayDeps = {},
): Promise<ForceReplayResult> {
  const writeMeta = deps.setMetaFn ?? setMeta
  const trimFn = deps.trimFn ?? trimStore
  const backfillFn = deps.backfillFn ?? runBackfill
  const started = Date.now()
  const report = async (
    ok: boolean,
    cursorMs: number | null,
    extra: Pick<ForceReplayResult, 'failed' | 'skipped' | 'healed'> = {},
  ): Promise<ForceReplayResult> => ({
    ok,
    ranMs: Date.now() - started,
    cursorMs,
    eventCount: await countEvents().catch(() => 0),
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
    ...extra,
  })
  // A lease the store couldn't answer for is not held: a redis outage must not stand
  // every run down. Only an acquired lease is released.
  const lease = await acquireIngestLease(INGEST_LEASE_MS)
  if (lease === 'held') {
    return report(true, null, { skipped: 'ingest-in-progress' })
  }
  const releaseLease = async () => {
    if (lease === 'acquired') await releaseIngestLease()
  }
  // Write probe: a store rejecting writes dooms every leg. A failure trims and retries once.
  const probe = () => failureOf(writeMeta('lastRefreshedAt', String(started)))
  const storeFailed = await probe()
  let healed: string | undefined
  if (storeFailed) {
    const preflightTrimFailed = await failureOf(trimFn())
    const retried = await probe()
    if (retried) {
      await releaseLease()
      const failed: IngestFailures = { store: retried }
      if (preflightTrimFailed) failed.trim = preflightTrimFailed
      return report(false, null, { failed })
    }
    healed = storeFailed
  }
  const failed = await ingestThenTrim(
    () => backfillFn(undefined, started + SWEEP_DEADLINE_MS),
    deps,
  )
  // Released now, or the next tick stands down until the TTL runs out.
  await releaseLease()
  const cursor = await getMeta('lastReplayEnd').catch(() => null)
  const anyFailed = Object.keys(failed).length > 0
  return report(!anyFailed, cursor ? Number(cursor) : null, {
    ...(anyFailed ? { failed } : {}),
    ...(healed ? { healed } : {}),
  })
}

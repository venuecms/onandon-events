import '@tanstack/react-start/server-only'
import WebSocket from 'ws'
import {
  DAY_MS,
  EXTRAS_COLLECTION,
  atUri,
  envNumber,
  eventCollections,
  extrasTarget,
  ingestCutoffMs,
  parseAtUri,
  toEvent,
  toExtras,
  withinIngestHorizon,
} from './parse'
import { backfillDueRepos, registerSeedDids } from './backfill'
import { discoverReposIfDue } from './discovery'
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
} from './store'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '#/lib/venues/types'
import { RSVP_COLLECTION } from '#/lib/rsvp/types'
import { parseRsvpStatus } from '#/lib/rsvp/rsvp'
import { POST_COLLECTION } from '#/lib/posts/types'
import { quotedEventPost } from '#/lib/posts/embed'
import { isObject } from '#/lib/utils'
import type { PostRef, RsvpActivityUpsert, VenueEventsPage } from './store'

const COLLECTIONS = eventCollections()
const COLLECTION_SET = new Set(COLLECTIONS)
const JETSTREAM_HOST =
  process.env.JETSTREAM_HOST ?? 'jetstream2.us-east.bsky.network'
const HISTORY_DAYS = envNumber(process.env.JETSTREAM_HISTORY_DAYS, 30)
const MAX_LOOKBACK_DAYS = envNumber(process.env.JETSTREAM_MAX_LOOKBACK_DAYS, 30)
const REPLAY_MS = envNumber(process.env.JETSTREAM_REPLAY_MS, 55_000)
const IDLE_MS = envNumber(process.env.JETSTREAM_IDLE_MS, 20_000)
// A run that outlives the route's 300s maxDuration is killed wholesale, losing
// the trim, the feed-index pass and the status JSON. 210s leaves the later legs
// room after the replay budgets.
const SWEEP_DEADLINE_MS = envNumber(
  process.env.BACKFILL_SWEEP_DEADLINE_MS,
  210_000,
)
// Its own budget and cursor, because app.bsky.feed.post is the firehose's
// biggest collection and would otherwise starve event history. The lookback is
// minutes: a longer gap is abandoned, since posts have no listRecords backfill.
const POST_REPLAY_MS = envNumber(process.env.POST_REPLAY_MS, 45_000)
const POST_LOOKBACK_MIN = envNumber(process.env.POST_LOOKBACK_MIN, 60)
const REFRESH_MS = envNumber(process.env.JETSTREAM_REFRESH_MS, 60_000)
// Cross-instance lease for one cron run. There is no release — the TTL is the
// contract — so it must cover the whole run (maxDuration 300) without
// outlasting the cron interval (*/5), which pins it at 300s from both sides.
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

// Never resume more than `maxLookbackDays` back: jetstream throttles
// historical backfill, so an unbounded gap takes days to reach the live edge
// and new events never surface. Cold starts begin `historyDays` back.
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

// DIDs already persisted this process lifetime, so a busy repo doesn't issue a
// redis write on every commit.
const registeredRepos = new Set<string>()
function rememberRepo(did: string) {
  if (registeredRepos.has(did)) return
  registeredRepos.add(did)
  void addKnownRepo(did).catch(() => undefined)
}

// Single-flight guards against duplicate backfills. The staleness guard
// matters because the map is module-scoped: a sweep frozen by the end of its
// invocation leaves an entry that never settles, and joining it would hang.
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

// Retention-independent sync via listRecords. Every sweep shares one
// single-flight key, since sync stamps are per repo and two concurrent sweeps
// would re-pull the same stalest slice. An explicit batchSize of 0 means sweep
// nothing, hence the undefined check rather than truthiness.
function runBackfill(batchSize?: number, deadlineMs?: number): Promise<void> {
  return singleFlightBackfill('all', async () => {
    await registerSeedDids().catch(() => undefined)
    // The deadline covers discovery too: its relay walk is due nearly every
    // tick, and an unguarded slow relay could burn the whole function budget.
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

// Injectable so the mapping is testable without a socket. `typeof` ties each
// signature to store.ts, so a change there is a compile error rather than
// silent drift.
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

// Null when the commit can't feed the log: no parseable status, or a subject
// outside the configured event collections (RSVPs can reference any record).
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

// Returns the store write to await, or null when the message needs none.
// `collections` is injectable so tests don't depend on env-derived state.
export function applyCommit(
  msg: JetstreamMessage,
  writers: CommitWriters = storeWriters,
  collections: ReadonlySet<string> = COLLECTION_SET,
  cutoffMs = 0,
): Promise<void> | null {
  if (msg.kind !== 'commit') return null
  const c = msg.commit
  if (!c || !c.collection || !msg.did || !c.rkey) return null

  // Presence records flow through the same firehose, so the mirror self-heals
  // and submitVenueClaim's write is only the read-your-writes fast path. Only
  // the fixed self rkey is a presence.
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

  // The volume filter: posts arrive at firehose scale, and a create whose
  // embed quotes no event collection returns null after pure string work. An
  // update is the exception — an edit that dropped its quote must clear the
  // stale item. No rememberRepo: the actor is a user, not an event repo.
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

  // RSVPs feed the activity log only. No rememberRepo — the actor is a user, not
  // an event repo, and backfilling an RSVP-only repo would find no events.
  if (c.collection === RSVP_COLLECTION) {
    if (c.operation === 'delete') {
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    if (c.operation !== 'create' && c.operation !== 'update') return null
    const rsvp = toRsvpUpsert(msg.did, c.rkey, c.record ?? {}, collections)
    if (!rsvp) {
      // An unparseable record still expresses the actor's latest intent, so
      // clear what the old version logged rather than leave a stale "going".
      return writers.deleteRsvpActivity(msg.did, c.rkey)
    }
    return writers.upsertRsvpActivity(rsvp)
  }

  const isExtras = c.collection === EXTRAS_COLLECTION
  if (!isExtras && !collections.has(c.collection)) return null

  // Discover the repo so later runs backfill its full history via listRecords —
  // the firehose carries this commit once and drops it after ~24h.
  writers.rememberRepo(msg.did)
  const record = c.record ?? {}

  if (isExtras) {
    // Keyed by (did, rkey) so a commit maps to one store key with no read,
    // which keeps dispatch order-independent — the firehose gives no ordering
    // guarantee between a sidecar and its event. Deletes carry no body, so an
    // `event` ref naming any *other* pair escapes its own delete: a known
    // trade, since the only live publisher refs its own repo on the same rkey.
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
  // A replayed commit is recent, but the event it carries can be dated years
  // back and must not bypass the backfill's cap.
  if (withinIngestHorizon(event, cutoffMs)) {
    return writers.upsertEvent(event)
  }
  if (c.operation === 'update') {
    // An update that moved an indexed event behind the cutoff must converge,
    // or the stale version serves a wrong future date until the trim ages it
    // out. Gated-out *creates* are skipped without eviction: a historical
    // replay walks early versions in order, and deleting on one would clobber
    // the newer in-horizon version the backfill already indexed.
    return writers.deleteEvent(uri)
  }
  return null
}

// So a first page view shows network events where the cron has never run, e.g.
// preview deploys. The batch caps repo count and the budget caps wall-clock,
// so a cold view still renders if a PDS crawls.
const COLD_BACKFILL_BATCH = envNumber(process.env.COLD_BACKFILL_BATCH, 12)
const COLD_SWEEP_BUDGET_MS = envNumber(process.env.COLD_SWEEP_BUDGET_MS, 8_000)

// For request paths that fire a store write after their canonical (PDS) write
// has landed: a user-facing response must not wait out a database timeout for a
// write that heals on its own.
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

// The cursor must advance past skipped messages too, or the next run
// re-streams what this one ignored. Jetstream emits machine JSON with this
// exact key, so a regex read is reliable.
const TIME_US_RE = /"time_us"\s*:\s*(\d+)/

export function readTimeUs(text: string): number {
  const m = TIME_US_RE.exec(text)
  if (!m) return 0
  const t = Number(m[1])
  return Number.isFinite(t) ? t : 0
}

// On any natural end (budget, idle, live edge) record how far the stream got.
// Socket errors resolve without recording, so progress since the last
// successful run is replayed again rather than skipped.
type SocketRun = {
  url: string
  budgetMs: number
  // The event collections go quiet and end on idle, but the posts firehose
  // never does — reaching "now" is its only natural end. Optional rather than
  // a zero sentinel, so "absent" is not representable as a timestamp.
  liveEdgeUs?: number
  // Return true to skip JSON.parse for a raw message. The posts leg lives on
  // this, since parsing the whole network's posts spends the budget on CPU.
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
    // Single-fire gate: without it every message buffered behind the first
    // finish(true) re-fires it, and the ws 'close' following our own close()
    // races a stop(false) against the in-flight stop(true). Set before any
    // await, it also freezes `pending` so the drain below is a full snapshot.
    let stopped = false
    const pending: Promise<unknown>[] = []
    const stop = async (record: boolean) => {
      if (stopped) return
      stopped = true
      // stop() is fired as `void stop(…)`, so nothing here may throw: an
      // escaping rejection goes unhandled and leaves the run promise pending
      // forever. In production that was a redis OOM failing the cursor write,
      // burning every cron run to the 300s kill with the trim never reached.
      try {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        // Recording the cursor past a commit whose store write failed would
        // skip it forever, and posts have no listRecords backfill to heal it.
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
        // Monotonic, like the skip branch: one out-of-order frame must not
        // rewind the cursor past commits already applied.
        if (typeof msg.time_us === 'number' && msg.time_us > latestTimeUs) {
          latestTimeUs = msg.time_us
        }
        // Outcome-mapped immediately: a rejected promise sitting unhandled in
        // `pending` until the drain fires the unhandledRejection hook.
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
  // One clock reading drives both the replay cursor and the ingest horizon,
  // so the two windows describe the same instant.
  const nowMs = Date.now()
  const cursorMs = computeReplayCursorMs(
    storedMs,
    nowMs,
    HISTORY_DAYS,
    MAX_LOOKBACK_DAYS,
  )
  // A replayed commit is recent, but the event it carries can be dated years
  // back and must not bypass the backfill's cap.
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

// Only creates are skipped: they are the firehose's bulk, and one matters only
// if it quotes an event collection, whose NSID appears verbatim in the embed
// uri. Keying the skip on the create marker makes wire-format drift fail open
// — the filter degrades to parsing everything rather than dropping deletes.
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

// Its own socket, cursor and budget. Runs only inside the leased cron
// pipeline, which is its overlap exclusion, so it carries no inflight slot.
//
// Deletes are collected rather than applied inline, since probing each with
// its own serialized redis read would hold the pipeline past the socket budget.
// The flush runs before the cursor write, so a cursor only advances past
// deletes that landed.
async function runPostReplay(): Promise<void> {
  const raw = await getMeta('lastPostReplayEnd')
  const parsed = raw ? Number(raw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  const nowMs = Date.now()
  // Minutes-scale lookback: posts have no analogue of the event replay's
  // day-scale history/lookback distinction.
  const floorMs = nowMs - POST_LOOKBACK_MIN * 60_000
  const cursorMs = Math.min(Math.max(storedMs ?? floorMs, floorMs), nowMs)
  const deletes: PostRef[] = []
  const writers: CommitWriters = {
    ...storeWriters,
    deletePostActivity: async (actor, rkey) => {
      deletes.push({ actor, rkey })
    },
    // Deferring reorders deletes after every upsert in the window, so a later
    // commit for the same record must cancel the queued delete or have its
    // restored entry flushed away at the end.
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
    // cutoffMs only gates the event-record branch, which this socket's messages
    // never reach; the posted entries' ordering clamp lives in derivePostActivity.
    apply: (msg) => applyCommit(msg, writers, COLLECTION_SET, 0),
    record: async (endMs) => {
      await deletePostActivities(deletes)
      await setMeta('lastPostReplayEnd', String(endMs))
    },
  })
}

// The guard lives on globalThis, so a function frozen mid-replay leaves a
// promise that never settles. The window is the replay's hard cap plus margin,
// so a genuinely running replay is joined rather than duplicated.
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
    // Never awaited unbounded: the staleness check rules out a promise
    // registered long ago, not one registered moments ago by an invocation
    // that then froze. Capping the join keeps the sweep and the trim running.
    const remaining = existing.startedAt + REPLAY_STALE_MS - nowMs
    // Raced directly rather than swallowed by awaitWithBudget's catch, since a
    // joined replay's failure is this caller's too. A budget expiry still
    // resolves: a slow run is not a known-failed one.
    return Promise.race([
      existing.promise,
      awaitWithBudget(existing.promise, Math.max(1, remaining)),
    ])
  }
  // Only if the slot still holds *this* replay: a superseded one can settle
  // after its successor registered, and a blind reset erases the live entry.
  const promise: Promise<void> = runReplay().finally(() => {
    if (getInflight()?.promise === promise) setInflight(null)
  })
  setInflight({ promise, startedAt: nowMs })
  return promise
}

// Replay, then backfill, then trim — strictly ordered, and the order matters.
//
// The replay is cut off by a hard timer mid-history, so for any record edited
// after that cutoff it writes an *older* version than the listRecords walk
// reads. Sequencing the walk last makes it authoritative; overlapped, the
// rev-skip pins the stale payload rather than healing it.
//
// The trim's capacity pass clears the evicted repos' cached revs, so a sweep
// worker finishing afterwards would re-stamp a rev from a pre-trim snapshot.
//
// A failing stage never aborts the ones after it, but each failure is reported
// so the cron endpoint surfaces a broken pipeline instead of answering ok.
export type IngestFailures = {
  // The write-probe preflight: set when the store refuses writes outright and
  // the run stood down instead of burning the budget on legs that cannot land.
  store?: string
  replay?: string
  postReplay?: string
  backfill?: string
  trim?: string
}

function reason(err: unknown): string {
  // Never '': downstream sentinels are checked by truthiness, so an
  // empty-message Error would read as "no failure".
  const msg = err instanceof Error ? err.message : String(err)
  return msg || 'unknown-error'
}

// undefined on success, reason(err) on rejection. One spelling of it, since
// hand-ordering .then(onSuccess, onFailure) at each site invites a
// transposition that compiles cleanly and reports success as failure.
function failureOf(p: Promise<unknown>): Promise<string | undefined> {
  return p.then(() => undefined, reason)
}

// A deps object, not positional parameters: these share the exact signature, and
// transposing two would compile cleanly while silently reordering pipeline legs.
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
  // After the backfill on purpose: a post upsert is gated on its quoted event
  // existing, and a dropped post gets no second chance once the cursor passes.
  // It is a writer too, so it stays inside the lease and ahead of the trim.
  await postReplayFn().catch((err: unknown) => {
    failed.postReplay = reason(err)
  })
  // Last, and inside the lease: it deletes, so it must see the state the writers
  // above leave behind.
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
  // Injectable so a test with its own clock brings its own memo instead of
  // inheriting another test's verdict (see FRESHNESS_MEMO).
  memo?: FreshnessMemo
}

// A page render gets roughly 15s against the cron's 300s, so it must never
// start a replay: the function would die mid-socket having made partial,
// out-of-order writes, which the rev-skip pins rather than heals.
//
// It does a bounded listRecords sweep instead, at most once per REFRESH_MS.
// That is safe where a replay is not, since the walk writes each repo's
// authoritative current state and overlapping walks converge.
//
// Deliberately NOT single-flighted even though one render reaches it from more
// than one server fn: the gates are read-then-act, but the sweep itself is
// already collapsed by runBackfill's singleFlightBackfill('all').

// "Fresh until": within a window a read already proved, re-reading
// lastRefreshedAt can only answer fresh again. Per-process state is safe
// because another instance can only move the stamp forward, so a memoized
// verdict never claims freshness the store would deny.
export type FreshnessMemo = { freshUntilMs: number }

const FRESHNESS_MEMO: FreshnessMemo = { freshUntilMs: 0 }

export async function ensureFresh(deps: RefreshDeps = {}): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  // The stamp must land in the store the staleness read above consults, or the
  // rate limit breaks and every stale render pays the cold sweep.
  const writeMeta = deps.setMetaFn ?? setMeta
  // This gate decides whether the store the sweep would refill is empty, so it
  // has to count the store the sweep writes into.
  const count = deps.countEventsFn ?? countEvents
  const leaseHeld = deps.leaseHeldFn ?? isIngestLeaseHeld
  const backfill = deps.backfillFn ?? runBackfill
  const nowMs = deps.nowMs ?? Date.now()
  const memo = deps.memo ?? FRESHNESS_MEMO

  if (nowMs < memo.freshUntilMs) return
  const lastRefreshedRaw = await readMeta('lastRefreshedAt')
  const lastRefreshed = lastRefreshedRaw ? Number(lastRefreshedRaw) : 0
  // The coldness probe below is a round trip of its own, so it stays behind this
  // gate — the fresh case is every SSR render in steady state.
  if (nowMs - lastRefreshed <= REFRESH_MS) {
    // Clamped to this process's clock: the stamp comes from another machine,
    // and a skewed-forward one would extend the memoized window by the skew.
    memo.freshUntilMs = Math.min(lastRefreshed, nowMs) + REFRESH_MS
    return
  }

  // Only an *empty* store pays this inline, since the sweep blocks the render:
  // for a warm-but-stale store it would charge its budget to the TTFB of every
  // SSR path past the refresh window, for repos the cron already sweeps. The
  // cost is that an environment without the cron stops advancing here.
  if ((await count()) !== 0) return
  if (await leaseHeld().catch(() => true)) return

  // Before sweeping, not after: this is the rate limit on re-paying the
  // budget. The memo mirrors the stamp only when the write landed, since a
  // failed write leaves no cross-instance limit for other processes.
  await writeMeta('lastRefreshedAt', String(nowMs))
    .then(() => {
      memo.freshUntilMs = nowMs + REFRESH_MS
    })
    .catch(() => undefined)
  // The deadline travels with the sweep: awaitWithBudget only stops the render
  // waiting, and the abandoned sweep keeps running as the entry a later cron
  // run joins. Date.now(), NOT nowMs — the sweep compares against the real
  // clock, so an injected clock slightly in the past pre-expires it and turns
  // this into a no-op behind a freshness stamp that blocks the retry.
  await awaitWithBudget(
    backfill(COLD_BACKFILL_BATCH, Date.now() + COLD_SWEEP_BUDGET_MS),
    COLD_SWEEP_BUDGET_MS,
  )
}

// The cold-start sweep is what populates a log a fresh deploy would otherwise
// read as empty. Here rather than beside loadSocialActivity, because the store
// module must stay importable without this one.
export async function freshSocialActivity(): Promise<
  Awaited<ReturnType<typeof loadSocialActivity>>
> {
  await ensureFresh()
  return loadSocialActivity()
}

// URIs, no payloads: one read answers both "is this a venue this app knows" and
// "what do its events name it", rather than asking once per question (VEN-862).
export async function getEventUrisByDid(
  did: string,
  opts: { limit?: number } = {},
): Promise<string[]> {
  await ensureFresh()
  const byDid = await loadEventUrisByDids([did], { perDidLimit: opts.limit })
  return byDid.get(did) ?? []
}

// One page of a repo's events, reading only the rows it returns (VEN-862).
export async function getVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage> {
  await ensureFresh()
  return loadVenueEventsPage(did, opts, nowMs)
}

// Injectable collaborators for forceReplay, so the preflight and stand-down are
// testable without a socket or a real store.
export type ForceReplayDeps = IngestDeps & {
  // Derived from RefreshDeps, not re-declared: a hand-copied deadline-only
  // signature here would let `backfillFn: runBackfill` typecheck via parameter
  // bivariance and feed the epoch-ms deadline into the batchSize slot.
  backfillFn?: RefreshDeps['backfillFn']
  // The probe must test the store the pipeline is about to write into; pinning
  // it to the redis-only writer would let a Postgres outage pass preflight and
  // burn the whole cron budget on doomed writes.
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
  // Set when the write probe failed but the trim freed enough memory for the
  // retry to pass: the run proceeded, but a store thrashing at its maxmemory
  // boundary must still show up in the cron log.
  healed?: string
}

export async function forceReplay(
  deps: ForceReplayDeps = {},
): Promise<ForceReplayResult> {
  const writeMeta = deps.setMetaFn ?? setMeta
  const trimFn = deps.trimFn ?? trimStore
  const backfillFn = deps.backfillFn ?? runBackfill
  const started = Date.now()
  // One builder for every exit so the report shape cannot drift between paths,
  // and so a store that flaps after the pipeline ran degrades the count/cursor
  // fields instead of discarding the per-leg failure detail.
  const report = async (
    ok: boolean,
    cursorMs: number | null,
    extra: Pick<ForceReplayResult, 'failed' | 'skipped' | 'healed'> = {},
  ): Promise<ForceReplayResult> => ({
    ok,
    ranMs: Date.now() - started,
    cursorMs,
    // The one log a human reads must describe the store the pipeline fed.
    eventCount: await countEvents().catch(() => 0),
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
    ...extra,
  })
  // Hold the pipeline lease for the whole run, since a pipeline can outlive its
  // own invocation. Standing down because another run owns it is a normal
  // outcome, not a failure, but it is reported so the cron log can tell it from
  // a run that actually ingested. A lease the store could not answer for is
  // *not* treated as held — that would turn a redis outage into a permanent
  // silent stand-down. Only a lease this run acquired is released: under 'error'
  // a DEL could clobber a concurrent pipeline's lease.
  const lease = await acquireIngestLease(INGEST_LEASE_MS)
  if (lease === 'held') {
    return report(true, null, { skipped: 'ingest-in-progress' })
  }
  const releaseLease = async () => {
    if (lease === 'acquired') await releaseIngestLease()
  }
  // Stamp the freshness window now that this run owns the pipeline, so a page
  // render doesn't pay a cold first-paint sweep underneath it. The stamp doubles
  // as a write probe: a store that rejects writes dooms every ingest leg, and
  // without this gate the run would burn its whole budget writing nothing, with
  // the status JSON killed along with it. A failed probe runs the trim first and
  // retries once; a store that still refuses stands down loudly and fast.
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
  // The firehose replay tracks the live edge and discovers repos; the listRecords
  // backfill guarantees each known repo's full history regardless of firehose
  // retention. The order is load-bearing (see ingestThenTrim). The sweep's
  // wall-clock deadline keeps a backlogged walk from pushing the run past the
  // platform's maxDuration — a killed run loses its trim and status report.
  const failed = await ingestThenTrim(
    () => backfillFn(undefined, started + SWEEP_DEADLINE_MS),
    deps,
  )
  // Hand the lease back immediately rather than letting the TTL run: a run that
  // finishes in 70s must not make the next tick stand down for the remaining 230s.
  await releaseLease()
  const cursor = await getMeta('lastReplayEnd').catch(() => null)
  const anyFailed = Object.keys(failed).length > 0
  return report(!anyFailed, cursor ? Number(cursor) : null, {
    ...(anyFailed ? { failed } : {}),
    ...(healed ? { healed } : {}),
  })
}

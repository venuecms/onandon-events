import '@tanstack/react-start/server-only'
import WebSocket from 'ws'
import type { EventFilters, VenueEvent } from './types'
import {
  DAY_MS,
  EXTRAS_COLLECTION,
  atUri,
  envNumber,
  eventCollections,
  extrasTarget,
  ingestCutoffMs,
  parseAtUri,
  toArtists,
  toEvent,
  withinIngestHorizon,
} from './parse'
import { backfillDueRepos, registerSeedDids } from './backfill'
import { discoverReposIfDue } from './discovery'
import { compareEventsForFeed, paginateEvents } from './page'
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
  loadAllEvents,
  loadEventUrisByDids,
  loadEventsByDid,
  loadVenueEventsPage,
  migrateExtrasKeys,
  rebuildFeedIndex,
  releaseIngestLease,
  searchEvents,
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
// How long after the cron run starts the listRecords sweep may still pick up
// new repos. The route's maxDuration is 300s (nitro.config.ts) and a run that
// outlives it is killed wholesale — losing the trim, the feed-index pass, and
// the status JSON the cron log depends on. 210s leaves the later legs their
// room after the ~55s replay and ~45s posts budgets.
const SWEEP_DEADLINE_MS = envNumber(
  process.env.BACKFILL_SWEEP_DEADLINE_MS,
  210_000,
)
// The posts replay gets its own budget and cursor: app.bsky.feed.post is
// the firehose's biggest collection, so sharing the event replay's cursor
// would let post volume starve event history behind the shared hard timer.
// The lookback is minutes, not days — post items are news, the replay
// window is their backfill (like RSVPs), and a deep cold-start cursor
// would spend whole cron runs replaying old posts at throttled speed while
// fresh ones never surface. Within the lookback an interrupted run
// converges (the cursor records how far the stream actually got, and
// filtered socket throughput far exceeds the network's real-time post
// rate); a gap *longer* than the lookback is abandoned by design — the
// cursor clamps forward and that window's posts never surface, the same
// trade the event replay makes at day scale, accepted here because posts
// have no listRecords backfill to recover through and stale "X posted
// about" items are not worth a multi-run catch-up crawl.
const POST_REPLAY_MS = envNumber(process.env.POST_REPLAY_MS, 45_000)
const POST_LOOKBACK_MIN = envNumber(process.env.POST_LOOKBACK_MIN, 60)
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
function runBackfill(batchSize?: number, deadlineMs?: number): Promise<void> {
  return singleFlightBackfill('all', async () => {
    await registerSeedDids().catch(() => undefined)
    // The deadline covers discovery too: its relay walk is due essentially
    // every cron tick, and an unguarded slow relay could burn the whole
    // function budget before the repo sweep ever consulted its deadline.
    await discoverReposIfDue({ deadlineMs })
    // Explicit undefined and absent are equivalent downstream (default
    // parameter for batchSize, `!== undefined` guards for deadlineMs), so no
    // conditional spread is needed.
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

  // Posts feed the activity log only, and arrive on their own socket at
  // firehose scale, so this branch is the volume filter the design hangs
  // on: a create whose embed doesn't quote one of our event collections —
  // the overwhelming steady state — returns null after pure string work,
  // never touching the store. Updates are the one exception: an edit that
  // dropped its event quote must clear the stale item (app.bsky treats
  // posts as immutable, but the repo layer allows puts). Deletes carry no
  // body, so they can't be filtered here; the store bounds them to one
  // point read against the post ref. No rememberRepo — the actor is a
  // user, not an event repo (same reasoning as RSVPs below).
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
    // Sidecar record carrying artists for a calendar event. Extras are keyed
    // by (did, rkey) — the `event` strong ref's pair when present, otherwise
    // the sidecar's own — so a commit maps to exactly one store key with no
    // store read, which is what keeps the dispatch synchronous and
    // order-independent: the firehose delivers no ordering guarantee between
    // a sidecar and the event it describes, and the read-time join picks the
    // key up from the event's own (did, rkey) whichever collection it lands
    // in. Deletes have no record body, so they resolve to the same same-rkey
    // home a ref-less upsert used; an `event` ref naming any *other* (did,
    // rkey) escapes its own delete. That asymmetry is a known trade: the
    // only live publisher (venue-platform) refs its own repo on the same
    // rkey, where the two resolutions agree. A malformed at:// ref resolves
    // to no target at all (see extrasTarget) and the commit is dropped.
    const target = extrasTarget(msg.did, c.rkey, record)
    if (!target) return null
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

// Exported for request paths that fire a store write after their canonical
// (PDS) write has landed: the mirror may be slow during a Postgres brownout,
// and a user-facing response must not wait out a database timeout for a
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

// One source of the subscribe URL shape for every socket leg.
function buildUrl(collections: string[], cursorUs: number): string {
  const params = collections
    .map((c) => `wantedCollections=${encodeURIComponent(c)}`)
    .join('&')
  return `wss://${JETSTREAM_HOST}/subscribe?${params}&cursor=${cursorUs}`
}

// Cheap time_us extraction for messages the parse filter skips: the cursor
// must still advance past them or the next run re-streams what this one
// deliberately ignored. Jetstream emits machine-generated JSON with this
// exact key, so a regex read is reliable where a full parse is waste.
const TIME_US_RE = /"time_us"\s*:\s*(\d+)/

export function readTimeUs(text: string): number {
  const m = TIME_US_RE.exec(text)
  if (!m) return 0
  const t = Number(m[1])
  return Number.isFinite(t) ? t : 0
}

// One bounded jetstream socket run: apply each commit, then on any natural
// end (budget, idle, live edge) record how far the stream actually got —
// as ms, the unit every cursor meta key stores — so the next run resumes
// there. Socket errors/closures resolve without recording: progress since
// the last successful run is replayed again rather than skipped.
type SocketRun = {
  url: string
  budgetMs: number
  // Stop once the stream's own clock passes this instant (µs). The event
  // collections go quiet and end on idle, but the posts firehose never
  // idles — reaching "now" is its only natural end, and without this
  // every steady-state run would burn its full budget streaming live
  // posts. Optional rather than a zero sentinel: "absent" must not be
  // representable as a timestamp.
  liveEdgeUs?: number
  // Return true to skip JSON.parse (and apply) for a raw message. The
  // posts leg lives on this: parsing the whole network's post payloads to
  // find the handful quoting an event would spend the budget on CPU.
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
    // Single-fire gate. Without it the live-edge exit is a mess of races:
    // every message still buffered behind the first finish(true) re-fires
    // it (re-running the cursor write), the ws 'close' that follows our own
    // close() races a stop(false) against the in-flight stop(true) — and
    // whichever resolves first ends the run, possibly before the cursor
    // write was awaited. Set synchronously before any await, it also
    // freezes the pending set, so the Promise.allSettled drain below is a
    // complete snapshot rather than racing late arrivals.
    let stopped = false
    const pending: Promise<unknown>[] = []
    const stop = async (record: boolean) => {
      if (stopped) return
      stopped = true
      // stop() is fired as `void stop(…)`, so nothing in here may throw: an
      // escaping rejection both goes unhandled and leaves the run promise
      // pending forever. The production shape of that was a redis OOM
      // failing the cursor write — every cron run then burned to the
      // platform's 300s kill with the memory-freeing trim leg never reached.
      // resolve() is the try's last statement and every failure funnels into
      // the catch's reject(), so the promise settles exactly once on every
      // path. A failed run settles as REJECTED, so the pipeline reports
      // failed.replay/failed.postReplay instead of a clean run.
      try {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        // Every write's outcome, not just the cursor's: a commit whose store
        // write failed is NOT covered, and recording the cursor past it would
        // skip it forever — posts have no listRecords backfill to heal from.
        // Failed writes end the run like a socket error: cursor stays put,
        // the window re-replays next run, and the failure is visible.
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
        // Outcome-mapped immediately (never pushed raw): a rejected promise
        // sitting in `pending` without a handler until the stop() drain would
        // fire the process-level unhandledRejection hook in the meantime.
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
  // Same ingest horizon as the backfill: a replayed commit is recent, but the
  // event it carries can be dated years back and must not bypass the cap.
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

// Raw-text filter for the posts socket. Only creates are ever skipped —
// they are the firehose's bulk, and a create matters only if it quotes one
// of our event collections, whose NSID then appears verbatim in the embed
// uri (probed behind a single cheap check for the record-embed type that
// both quote shapes share). Deletes (no body to inspect), updates (an edit
// that *dropped* its event quote must still clear the stale item), and
// anything unrecognized all parse. Keying the skip on the create marker
// also makes wire-format drift fail open: if jetstream ever reserializes
// the envelope, the filter degrades to parsing everything instead of
// silently discarding deletes.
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

// The posts leg of the replay: its own socket, cursor and budget (see
// POST_REPLAY_MS above for why it can't share the event replay's). Runs
// only inside the leased cron pipeline, which is also its overlap
// exclusion — unlike replay() there is no page-driven caller to guard
// against, so it carries no inflight slot of its own.
//
// Deletes are collected rather than applied inline: the socket sees every
// post delete on the network, and probing each with its own serialized
// redis read would hold the pipeline far past the socket budget on a deep
// window (see deletePostActivities). The flush runs inside record — after
// the upsert drain, before the cursor write — so a cursor only ever
// advances past deletes that actually landed; on an error exit neither
// happens and the window replays.
async function runPostReplay(): Promise<void> {
  const raw = await getMeta('lastPostReplayEnd')
  const parsed = raw ? Number(raw) : NaN
  const storedMs = Number.isFinite(parsed) ? parsed : null
  const nowMs = Date.now()
  // Minutes-scale lookback, clamped in ms directly — posts deliberately
  // have no analogue of the event replay's day-scale history/lookback
  // distinction.
  const floorMs = nowMs - POST_LOOKBACK_MIN * 60_000
  const cursorMs = Math.min(Math.max(storedMs ?? floorMs, floorMs), nowMs)
  const deletes: PostRef[] = []
  const writers: CommitWriters = {
    ...storeWriters,
    deletePostActivity: async (actor, rkey) => {
      deletes.push({ actor, rkey })
    },
    // Deferring deletes reorders them after every upsert in the window, so
    // a later commit for the same record must cancel the queued delete —
    // otherwise a quote-dropping edit (or a delete) followed by a
    // re-quoting commit would have its restored entry flushed away at the
    // end. Commits arrive in firehose order, so "later upsert wins" is
    // exactly the record's true final state.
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
    // cutoffMs only gates the event-record branch, which this socket's
    // messages never reach; the posted entries' own ordering clamp lives
    // in derivePostActivity.
    apply: (msg) => applyCommit(msg, writers, COLLECTION_SET, 0),
    record: async (endMs) => {
      await deletePostActivities(deletes)
      await setMeta('lastPostReplayEnd', String(endMs))
    },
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
    // A joined replay's failure is still this caller's failure: raced
    // directly, the rejection propagates to the joiner instead of being
    // swallowed by awaitWithBudget's internal catch — while a budget expiry
    // still resolves (the joined run is not known to have failed, just to be
    // slow), with the eventual rejection absorbed by that same catch.
    return Promise.race([
      existing.promise,
      awaitWithBudget(existing.promise, Math.max(1, remaining)),
    ])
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
  // The write-probe preflight: set when the store refuses writes outright
  // (e.g. redis at maxmemory) and the run stood down instead of burning the
  // function budget on legs that cannot land.
  store?: string
  migrate?: string
  replay?: string
  postReplay?: string
  backfill?: string
  trim?: string
  feedIndex?: string
}

function reason(err: unknown): string {
  // Never '': every failure sentinel downstream is `string | undefined`
  // checked by presence-as-truthiness, and an empty-message Error reading as
  // "no failure" would silently defeat the write-probe stand-down.
  const msg = err instanceof Error ? err.message : String(err)
  return msg || 'unknown-error'
}

// "Failure as string | undefined": undefined on success, reason(err) on
// rejection. The single spelling of the probe/leg-failure contract — hand-
// ordering .then(onSuccess, onFailure) at each site invites a transposition
// that compiles cleanly and reports success as failure.
function failureOf(p: Promise<unknown>): Promise<string | undefined> {
  return p.then(() => undefined, reason)
}

// A deps object, not positional parameters: four of these share the exact
// signature, and transposing two of them would compile cleanly while
// silently reordering pipeline legs — the one hazard this function exists
// to rule out.
export type IngestDeps = {
  replayFn?: () => Promise<void>
  postReplayFn?: () => Promise<void>
  trimFn?: () => Promise<void>
  feedIndexFn?: () => Promise<number>
}

export async function ingestThenTrim(
  backfillFn: () => Promise<void>,
  deps: IngestDeps = {},
): Promise<IngestFailures> {
  const replayFn = deps.replayFn ?? replay
  const postReplayFn = deps.postReplayFn ?? runPostReplay
  const trimFn = deps.trimFn ?? trimStore
  const feedIndexFn = deps.feedIndexFn ?? rebuildFeedIndex
  const failed: IngestFailures = {}
  await replayFn().catch((err: unknown) => {
    failed.replay = reason(err)
  })
  await backfillFn().catch((err: unknown) => {
    failed.backfill = reason(err)
  })
  // The posts leg runs after the backfill on purpose: a post upsert is
  // gated on its quoted event existing in the store, and unlike RSVPs
  // (which re-fire on status changes) a dropped post has no second chance
  // once the cursor passes it — posts have no listRecords backfill. Events
  // the replay just discovered are indexed by the walk above before their
  // quoting posts are judged. It is a writer too, so it stays inside the
  // lease and ahead of the trim.
  await postReplayFn().catch((err: unknown) => {
    failed.postReplay = reason(err)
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
  backfillFn?: (batchSize?: number, deadlineMs?: number) => Promise<void>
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
//
// Deliberately NOT single-flighted here, though one render now reaches this
// from more than one server fn (the venue page's profile and events halves
// resolve in the same loader's Promise.all — VEN-862). The gates are
// read-then-act, so two concurrent callers can both pass them, but the thing
// that would actually cost something — the sweep — is already collapsed one
// level down by runBackfill's singleFlightBackfill('all'). What duplicates is
// a few meta GETs. Wrapping a shared promise around this instead buys those
// back at the price of a module-scoped promise that can wedge every SSR read
// path, and of joiners silently inheriting another caller's refresh failure,
// which is how fetchForYou decides `degraded`.
export async function ensureFresh(deps: RefreshDeps = {}): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  // Through setMeta, like the cron probe: the freshness stamp must land in
  // the store the staleness read above consults, or the stamp-before-sweep
  // rate limit breaks and every stale render pays the cold sweep. Under a
  // database that is Postgres (whose failure a pg-serving render already
  // eats at the read step); without one it is the redis leg, as before.
  const writeMeta = deps.setMetaFn ?? setMeta
  // The serving count, same store as the sweep's writes: this gate decides
  // whether the store the sweep would REFILL is empty, and the sweep fills
  // Postgres when a database is configured, redis when not — countEvents
  // routes identically.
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
  // searchStoredEvents, getVenueEventsPage) in exchange for a batch of repos the
  // cron is already sweeping. An empty feed is worth 8s; a populated one is
  // not. The cost: an environment where the cron never runs stops advancing
  // once this batch lands, and has to be driven by hitting /api/cron/replay.
  if ((await count()) !== 0) return
  if (await leaseHeld().catch(() => true)) return

  // Stamp before sweeping, not after: this is the rate limit on re-paying the
  // budget, and a sweep that fails or gets cut off must not let the next view
  // pay it again immediately.
  await writeMeta('lastRefreshedAt', String(nowMs)).catch(() => undefined)
  // The cooperative deadline travels with the sweep itself, not just this
  // await: awaitWithBudget only stops the render from waiting — the
  // abandoned sweep keeps running (or freezes with the lambda) and becomes
  // the in-flight entry a later cron run joins. Without a deadline of its
  // own, that inherited sweep is unbounded and can hold the joiner to the
  // platform kill; with one, it winds down within a page of resuming.
  // Date.now(), NOT nowMs: the sweep compares its deadline against the real
  // clock, so an injected scheduling clock even slightly in the past would
  // pre-expire the deadline and silently turn the cold sweep into a no-op —
  // behind a freshness stamp that then blocks the retry.
  await awaitWithBudget(
    backfill(COLD_BACKFILL_BATCH, Date.now() + COLD_SWEEP_BUDGET_MS),
    COLD_SWEEP_BUDGET_MS,
  )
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

// Which URIs one repo published, with the same freshness guarantee — the
// venue page's identity read. Member strings off the order index, no payloads:
// it answers both "is this a venue this app knows" and "what do its events
// name it" (for a repo small enough to decide), which is why the venue page
// gets them in one read rather than scanning the index once per question
// (VEN-862).
export async function getEventUrisByDid(
  did: string,
  opts: { limit?: number } = {},
): Promise<string[]> {
  await ensureFresh()
  const byDid = await loadEventUrisByDids([did], { perDidLimit: opts.limit })
  return byDid.get(did) ?? []
}

// One page of a repo's events — the venue page's read, with the same two-path
// contract as the feed (see fetchEvents). The index path reads only the
// payloads it returns; the scan is the fallback for whatever it declines, and
// is still correct, only slow. Freshness is checked once, around both.
export async function getVenueEventsPage(
  did: string,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): Promise<VenueEventsPage> {
  await ensureFresh()
  const fast = await loadVenueEventsPage(did, opts, nowMs)
  if (fast) return fast
  const sorted = sortForFeed(await loadEventsByDid(did), nowMs)
  const page = paginateEvents(sorted, opts, nowMs)
  return {
    events: page.events,
    nextCursor: page.nextCursor,
    matched: sorted.length,
  }
}

// Injectable collaborators for forceReplay, so the preflight/stand-down
// behavior is testable without a socket or a real store. The pipeline legs
// ride the same IngestDeps that ingestThenTrim takes.
export type ForceReplayDeps = IngestDeps & {
  // Derived from RefreshDeps, not re-declared: ONE injectable backfill shape
  // module-wide, enforced by the type system. A hand-copied deadline-only
  // signature here would let `backfillFn: runBackfill` typecheck via
  // parameter bivariance and silently feed the epoch-ms deadline into the
  // batchSize slot: an unbounded, deadline-less sweep — the exact regression
  // this deadline exists to prevent.
  backfillFn?: RefreshDeps['backfillFn']
  // Only the write probe goes through this, and it defaults to setMeta —
  // the SERVING store's meta writer: Postgres under a database, the redis
  // leg without one. The probe must test the store the pipeline is about to
  // write into; pinning it to the redis-only writer would let a Postgres
  // outage pass preflight and burn the whole cron budget on doomed writes.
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
  // Set when the write-probe preflight failed but the trim freed enough
  // memory for the retry to pass: the run proceeded (ok can be true), but a
  // store thrashing at its maxmemory boundary must still show up in the cron
  // log — waiting for the heal to stop working would surface it at the worst
  // possible moment.
  healed?: string
}

export async function forceReplay(
  deps: ForceReplayDeps = {},
): Promise<ForceReplayResult> {
  const writeMeta = deps.setMetaFn ?? setMeta
  const trimFn = deps.trimFn ?? trimStore
  const backfillFn = deps.backfillFn ?? runBackfill
  const started = Date.now()
  // One builder for every exit so the report shape cannot drift between
  // paths — and so a store that flaps after the pipeline ran degrades the
  // count/cursor fields instead of throwing away the per-leg failure detail
  // this report exists to carry.
  const report = async (
    ok: boolean,
    cursorMs: number | null,
    extra: Pick<ForceReplayResult, 'failed' | 'skipped' | 'healed'> = {},
  ): Promise<ForceReplayResult> => ({
    ok,
    ranMs: Date.now() - started,
    cursorMs,
    // The serving store's count — the one log a human reads must describe
    // the store the pipeline actually fed: Postgres under a database, the
    // redis/memory leg without one.
    eventCount: await countEvents().catch(() => 0),
    collections: [...COLLECTIONS, EXTRAS_COLLECTION],
    ...extra,
  })
  // Hold the pipeline lease for the whole run: a pipeline that outlives its
  // own invocation would otherwise be overlapped by the next tick. Standing
  // down because another run owns it is a normal outcome, not a failure (ok
  // stays true), but it is reported so the cron log distinguishes it from a
  // run that actually ingested. A lease the store could not answer for is
  // *not* treated as held — that would turn a redis outage into a silent,
  // permanent stand-down; the run proceeds and its real failures surface.
  // Only a lease this run actually acquired is released at the end: under
  // 'error' (an OOM store rejects SET NX without saying whether a holder is
  // live) a DEL could clobber a concurrent pipeline's lease and invite the
  // writer/trim overlap the lease exists to prevent.
  const lease = await acquireIngestLease(INGEST_LEASE_MS)
  if (lease === 'held') {
    return report(true, null, { skipped: 'ingest-in-progress' })
  }
  const releaseLease = async () => {
    if (lease === 'acquired') await releaseIngestLease()
  }
  // Stamp the freshness window now that this run owns the pipeline, so a page
  // render doesn't pay a cold first-paint sweep underneath it (the stamp
  // otherwise only lands when the replay ends). The stamp doubles as a write
  // probe of the SERVING store — setMeta propagates the Postgres leg under a
  // database and the redis leg without one — because a serving store that
  // rejects writes dooms every ingest leg, and without this gate the run
  // would burn its whole function budget writing nothing, with the status
  // JSON (the only place failures surface) killed along with it. A redis at
  // maxmemory no longer stands the pipeline down when Postgres serves: its
  // best-effort legs log and move on, which is what lets the walk fill the
  // store that answers reads while the frozen keyspace awaits the drop. The
  // preflight's self-heal stays: a failed probe runs the trim first (whose
  // redis leg frees memory — deletes are the one command class an OOM redis
  // still accepts) and retries once; a store that still refuses stands down
  // loudly and fast. Trade accepted: a transient blip at tick start costs
  // the whole tick (reported, and healed by the next */5 tick) — a loud
  // lost tick beats weeks of silent ones.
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
  // Legacy extras-key rewrite (VEN-847). Under the lease so it cannot race a
  // concurrent pipeline's sidecar writes; a failure retries next tick and is
  // reported like any other leg — a persistently failing sweep would
  // otherwise retry invisibly forever.
  const migrateFailed = await failureOf(migrateExtrasKeys())
  // Firehose replay tracks the live edge and discovers repos; the direct
  // listRecords backfill guarantees each known repo's full history is present
  // regardless of firehose timing/retention. The two are independent — the
  // backfill's due-selection reads the known-repo set up front, so repos the
  // replay discovers wait for the next cron tick either way. The order is
  // load-bearing (see ingestThenTrim): the walk must land after the replay.
  // The sweep gets a wall-clock deadline so a backlogged walk can never push
  // the run past the platform's maxDuration — a killed run loses its trim,
  // feed-index, and status report, which is strictly worse than a shorter
  // sweep (unwalked repos stay stalest and lead the next batch anyway).
  const failed = await ingestThenTrim(
    () => backfillFn(undefined, started + SWEEP_DEADLINE_MS),
    deps,
  )
  if (migrateFailed) failed.migrate = migrateFailed
  // Hand the lease back immediately rather than letting the TTL run: a run
  // that finishes in 70s must not make the next tick stand down for the
  // remaining 230s.
  await releaseLease()
  const cursor = await getMeta('lastReplayEnd').catch(() => null)
  const anyFailed = Object.keys(failed).length > 0
  return report(!anyFailed, cursor ? Number(cursor) : null, {
    ...(anyFailed ? { failed } : {}),
    ...(healed ? { healed } : {}),
  })
}

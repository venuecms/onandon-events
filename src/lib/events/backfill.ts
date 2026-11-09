import '@tanstack/react-start/server-only'
import { PUBLIC_APPVIEW_URL } from '#/lib/auth/handle-typeahead'
import { isObject } from '#/lib/utils'
import {
  EXTRAS_COLLECTION,
  envNumber,
  eventCollections,
  extrasTarget,
  hasExtras,
  ingestCutoffMs,
  parseAtUri,
  parseCsvList,
  toEvent,
  toExtras,
  withinIngestHorizon,
} from './parse'
import { STORE_GENERATION } from '#/lib/db/migrations'
import {
  addKnownRepos,
  deleteEvent,
  getRepoState,
  getRepoStates,
  getRepoSweepCandidates,
  loadEventUrisByDids,
  markRepoSynced,
  setRepoState,
  setVenuePresence,
  upsertEvents,
  upsertExtras,
} from './store'
import type { RepoState } from './store'
import type { VenueEvent } from './types'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '#/lib/venues/types'

// Direct-from-PDS backfill. Jetstream only carries a repo's commits while the
// firehose happens to be replaying them (and drops anything older than its
// ~24h retention), so events published outside a replay window never surface.
// Reading each repo's history with com.atproto.repo.listRecords is
// retention-independent and deterministic: it returns the full collection.

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

export type BackfillDeps = {
  fetchFn?: FetchLike
  plcDirectoryUrl?: string
  appViewUrl?: string
  // Collections to pull as calendar events (mirrors jetstream COLLECTIONS).
  eventCollections?: string[]
  // Cap pages per collection so a hostile/huge repo can't run unbounded.
  maxPages?: number
  // Ingest horizon floor (ms since epoch). Injectable so tests with fixed
  // fixture dates stay deterministic — and deliberately separate from the
  // sweep's scheduling clock (SweepDeps.nowMs), so shifting when repos are
  // due can never shift which events are accepted.
  cutoffMs?: number
  // Injectable store writers keep unit tests independent of the store module.
  upsertEventsFn?: typeof upsertEvents
  upsertExtrasFn?: typeof upsertExtras
  // The reconcile pass (see reconcileRepo): what the store already holds for
  // the repo, and how a no-longer-published event leaves it.
  loadEventUrisFn?: typeof loadEventUrisByDids
  deleteEventFn?: typeof deleteEvent
  // Blast-radius cap on one walk's reconcile. Injectable so a test can drive
  // the refusal without fabricating hundreds of records.
  reconcileMax?: number
  // Shared removal budget for a whole sweep (see ReconcileBudget). Absent
  // means unbounded, which is right for a single-repo call; backfillDueRepos
  // mints one per sweep.
  reconcileBudget?: ReconcileBudget
  // Cached DID→PDS endpoint and last fully-walked repo rev (see RepoState).
  getRepoStateFn?: typeof getRepoState
  setRepoStateFn?: typeof setRepoState
  // How long a cached DID→PDS resolution is trusted before the DID document
  // is consulted again (bounds how long a repo migration can go unnoticed).
  pdsTtlMs?: number
  // Invoked as each repo finishes, so progress (e.g. sync stamps) is recorded
  // even if the batch is killed partway through by a serverless time limit.
  onResult?: (result: RepoBackfillResult) => Promise<void> | void
  // Wall-clock instant (ms epoch) after which workers stop picking up new
  // repos. In-flight repos finish and stamp; the unwalked tail stays
  // unstamped, so it sorts stalest and leads the next sweep's batch. This is
  // what keeps a backlogged cron run returning (with its trim and status
  // report) instead of being killed at the platform's maxDuration.
  deadlineMs?: number
}

export type RepoBackfillResult = {
  repo: string
  did: string | null
  events: number
  extras: number
  // Records parsed fine but fell outside the ingest horizon. Lets a sweep
  // distinguish "repo is empty" from "repo is all history" in cron output.
  skipped: number
  // Indexed events this walk removed because it no longer re-affirmed them
  // (see reconcileRepo). Kept separate from `events` because the two say
  // opposite things about a sweep, and because it is what backfillDueRepos
  // totals into the one log line that records the destructive pass — the
  // cron's status JSON carries no field for it.
  removed: number
  // True only when every event and extras walk finished without a fetch
  // failure. A partial read still upserts what it got, but must not be
  // stamped as a full sync or the missed tail would wait a whole resync
  // window. The presence heal is deliberately excluded (see backfillRepo).
  complete: boolean
  // True when the walk was skipped because the repo's latest commit rev
  // matches the last complete walk's — nothing to re-pull.
  unchanged?: boolean
  // Outcome of the venue-presence heal (policy: see backfillRepo); unset
  // when the repo never resolved.
  presence?: 'synced' | 'absent' | 'failed'
  error?: string
}

const DEFAULT_PLC = process.env.PLC_DIRECTORY_URL ?? 'https://plc.directory'
// Exported so every appview caller (backfill identity resolution, venue
// profile lookups) reroutes together under ATPROTO_APPVIEW_URL. The fallback
// is the one shared literal — the browser-side handle typeahead uses it
// directly, since no client bundle can read the env override.
export const DEFAULT_APPVIEW =
  process.env.ATPROTO_APPVIEW_URL ?? PUBLIC_APPVIEW_URL
const PAGE_LIMIT = 100
const DEFAULT_MAX_PAGES = 50
const DEFAULT_PDS_TTL_MS = envNumber(
  process.env.BACKFILL_PDS_TTL_MS,
  24 * 60 * 60 * 1000,
)
const FETCH_TIMEOUT_MS = envNumber(
  process.env.BACKFILL_FETCH_TIMEOUT_MS,
  10_000,
)
// Blast-radius cap on the reconcile pass: a walk that would remove more than
// this many of a repo's indexed events removes none and warns instead. Set
// well above any plausible real churn, because the thing it defends against
// is not churn — it is a PDS that answers a truncated record list as a
// complete one, which no `failed` check can detect (a short page with no
// cursor is indistinguishable from the end of a collection). Deliberately
// fail-safe: refusing leaves stale events the horizon trim still ages out,
// where proceeding would delete live ones.
//
// `BACKFILL_RECONCILE_MAX=0` turns the reconcile OFF — the emergency stop,
// and exactly zero is the spelling, because envNumber rejects a negative and
// hands back this default instead (so `-1` would leave removals fully
// enabled). Zero has to short-circuit rather than fall into the refusal
// branch below, which reports failure and would disable the rev-skip
// network-wide while flooding the log.
const DEFAULT_RECONCILE_MAX = envNumber(process.env.BACKFILL_RECONCILE_MAX, 500)

// The same bound again, but for a whole sweep. The per-repo cap is no defence
// against the one undetectable truncation shape (a short page with *no*
// cursor) when the truncating host is shared: hundreds of repos live on the
// same PDS, each one's diff sits comfortably under the per-repo cap, each
// one's DID document still names that host, and each one's second walk reads
// the same short list and agrees. Per-repo that is 500 events; across a shard
// it is thousands, and `deleteEvent` also takes social-activity members a
// re-walk cannot bring back. A sweep-wide budget turns that from "the size of
// the network" into "one tick's worth", with the rest refused and logged —
// loudest exactly where it matters most, the generation-3 convergence, which
// re-walks every repo with removals enabled.
const DEFAULT_RECONCILE_SWEEP_MAX = envNumber(
  process.env.BACKFILL_RECONCILE_SWEEP_MAX,
  2_000,
)

// Mutable so every repo in a sweep draws from one pool; `remaining` is the
// only state, decremented as removals land.
export type ReconcileBudget = { remaining: number }

// Default fetch with a per-request deadline. Backfill and discovery talk to
// arbitrary third-party PDSes; without a timeout, one hung socket blocks a
// worker slot — and on the cold path, the page render — until the serverless
// limit kills the whole request.
export const timedFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })

// Walk a cursor-paginated XRPC list endpoint, concatenating each page's rows.
// `failed` distinguishes a fetch/HTTP/parse failure — or hitting the page cap
// with a cursor still pending — from pagination simply ending, so callers can
// avoid treating a partial read as a complete one. Without the cap check, a
// list larger than maxPages pages would be silently truncated and stamped as
// fully read, losing the tail on every subsequent walk too.
// The caps ride an options object, not trailing positionals: maxPages and
// deadlineMs are adjacent same-type numbers, and transposing them would
// compile cleanly while turning a page cap into an epoch deadline (an
// unbounded walk) or the reverse (every walk instantly partial).
export type WalkLimits = {
  maxPages?: number
  deadlineMs?: number
  // Treat a page that returned no rows while handing back a cursor as a
  // partial read rather than the end of the list. Opt-in per caller, because
  // the callers want opposite defaults: only the repo walk feeds the
  // reconcile, where a truncated list read as complete deletes the tail
  // (see the verdict below), while the relay's listReposByCollection walk
  // may legitimately page past a filtered-out batch — and `failed` there
  // suppresses the discovery stamp, so a strict verdict would repeat the
  // 25×2000 relay walk on every tick. The public subscription feeds are the
  // remaining callers — the iCalendar export's bookmark walk, and the RSS
  // feed's bookmark and venue-follow walks — and each turns `failed` into a
  // 502 for the subscriber; they keep the lenient default too.
  emptyPageIsPartial?: boolean
}

export async function paginateXrpc(
  buildUrl: (cursor: string | undefined) => string,
  rowsKey: string,
  fetchFn: FetchLike,
  limits: WalkLimits = {},
): Promise<{ rows: unknown[]; failed: boolean }> {
  const maxPages = limits.maxPages ?? DEFAULT_MAX_PAGES
  const deadlineMs = limits.deadlineMs
  const rows: unknown[] = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page++) {
    // The page cap bounds request count but not wall-clock: a slow-but-alive
    // host can serve 50 pages at just under the fetch timeout each, holding a
    // sweep worker for hundreds of seconds past the sweep deadline that only
    // gates repo pickup. Checking the deadline per page caps the overshoot at
    // one page; `failed` marks the read partial so the walk is never stamped
    // complete.
    if (deadlinePassed(deadlineMs)) {
      return { rows, failed: true }
    }
    let res
    try {
      res = await fetchFn(buildUrl(cursor))
    } catch {
      return { rows, failed: true }
    }
    if (!res.ok) return { rows, failed: true }
    const body = await res.json().catch(() => null)
    if (!isObject(body)) return { rows, failed: true }
    const pageRows = Array.isArray(body[rowsKey])
      ? (body[rowsKey] as unknown[])
      : []
    rows.push(...pageRows)
    cursor = typeof body.cursor === 'string' ? body.cursor : undefined
    // An absent cursor is the only clean end of a list.
    if (!cursor) return { rows, failed: false }
    // A page that handed back a cursor without handing back a row is not an
    // ending: listRecords derives its cursor from the last record returned,
    // so no well-behaved host answers this way, while a truncating proxy or
    // an error body served as 200 does. The loop still breaks here either
    // way — that is what bounds a host repeating a stale cursor forever —
    // only the verdict is the caller's choice. For the record walk it has to
    // be `failed`: a walk stamped complete over a truncated list used to
    // merely lose the tail until the next sweep, where now the reconcile
    // would read that tail as withdrawn and delete it.
    if (pageRows.length === 0) {
      if (limits.emptyPageIsPartial !== true) return { rows, failed: false }
      // Logged, because this verdict is permanent for a host that emits a
      // cursor unconditionally rather than deriving it from the last record:
      // such a repo is never stamped, re-walks at the head of every batch,
      // and has its reconcile disabled — silently, since a partial walk is
      // otherwise an unremarkable outcome. One line names the repo to look at.
      console.warn(
        `[backfill] empty page with a live cursor, reading the walk as partial: ${buildUrl(undefined)}`,
      )
      return { rows, failed: true }
    }
  }
  return { rows, failed: cursor !== undefined }
}

export function rkeyFromUri(uri: string): string {
  return uri.split('/').pop() ?? ''
}

// Shared deadline predicate: one spelling of the undefined-guard and the
// >=-inclusive boundary, so the page-, stage-, and repo-level checks cannot
// drift.
export function deadlinePassed(deadlineMs: number | undefined): boolean {
  return deadlineMs !== undefined && Date.now() >= deadlineMs
}

// Resolve a handle or DID to a DID. DIDs pass through unchanged; handles are
// resolved through the appview's identity endpoint.
export async function resolveDid(
  handleOrDid: string,
  fetchFn: FetchLike,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<string | null> {
  const id = handleOrDid.trim()
  if (id.startsWith('did:')) return id
  if (!id) return null
  try {
    const res = await fetchFn(
      `${appViewUrl}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(id)}`,
    )
    if (!res.ok) return null
    const body = await res.json()
    if (isObject(body) && typeof body.did === 'string') return body.did
  } catch {
    /* ignore */
  }
  return null
}

// Resolve a DID to its PDS service endpoint. did:plc via the PLC directory;
// did:web via its well-known document.
export async function resolvePds(
  did: string,
  fetchFn: FetchLike,
  plcDirectoryUrl: string = DEFAULT_PLC,
): Promise<string | null> {
  const docUrl = didDocumentUrl(did, plcDirectoryUrl)
  if (!docUrl) return null
  try {
    const res = await fetchFn(docUrl)
    if (!res.ok) return null
    const doc = await res.json()
    if (!isObject(doc)) return null
    const services = Array.isArray(doc.service) ? doc.service : []
    for (const svc of services) {
      if (
        isObject(svc) &&
        typeof svc.id === 'string' &&
        svc.id.includes('atproto_pds') &&
        typeof svc.serviceEndpoint === 'string'
      ) {
        return svc.serviceEndpoint.replace(/\/$/, '')
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

function didDocumentUrl(did: string, plcDirectoryUrl: string): string | null {
  if (did.startsWith('did:plc:')) {
    return `${plcDirectoryUrl.replace(/\/$/, '')}/${did}`
  }
  if (did.startsWith('did:web:')) {
    const host = did.slice('did:web:'.length)
    if (!host) return null
    // did:web spec: ':' separates path segments; each segment is then
    // percent-decoded, which turns an encoded port (`%3A3000`) back into `:`.
    // Bare-domain DIDs resolve under /.well-known/; path-form DIDs resolve to
    // <path>/did.json directly.
    const segments = host.split(':').map((seg) => decodeURIComponent(seg))
    if (segments.length === 1) {
      return `https://${segments[0]}/.well-known/did.json`
    }
    return `https://${segments.join('/')}/did.json`
  }
  return null
}

// Fetch every record in a collection, following listRecords pagination.
// `failed` is true when the read ended on a fetch failure, so the result may
// be incomplete and the repo should not be stamped as fully synced. The
// empty-page verdict stays the caller's (see WalkLimits): the repo walk opts
// into the strict one because its completeness licenses the reconcile to
// delete, while the public subscription feeds — the iCalendar export and the
// RSS feed — turn `failed` into a 502 and have no reason to inherit that.
export async function listAllRecords(
  pds: string,
  did: string,
  collection: string,
  fetchFn: FetchLike,
  limits: WalkLimits = {},
): Promise<{
  records: Array<{ uri: string; cid?: string; value: Record<string, unknown> }>
  failed: boolean
}> {
  const { rows, failed } = await paginateXrpc(
    (cursor) => {
      const params = new URLSearchParams({
        repo: did,
        collection,
        limit: String(PAGE_LIMIT),
      })
      if (cursor) params.set('cursor', cursor)
      return `${pds}/xrpc/com.atproto.repo.listRecords?${params.toString()}`
    },
    'records',
    fetchFn,
    limits,
  )
  const records: Array<{
    uri: string
    cid?: string
    value: Record<string, unknown>
  }> = []
  for (const rec of rows) {
    if (!isObject(rec) || typeof rec.uri !== 'string') continue
    records.push({
      uri: rec.uri,
      cid: typeof rec.cid === 'string' ? rec.cid : undefined,
      value: isObject(rec.value) ? rec.value : {},
    })
  }
  return { records, failed }
}

// Current repo rev from com.atproto.sync.getLatestCommit. `repoMissing`
// separates "this host does not have the repo" (4xx — re-resolve the PDS)
// from a transient failure (timeout, 429, 5xx — keep the cached endpoint and
// fall back to a full walk; re-resolving would just re-probe the same busy
// host and turn one failed round trip into three).
async function latestCommitRev(
  pds: string,
  did: string,
  fetchFn: FetchLike,
): Promise<{ rev: string | null; repoMissing: boolean; repoGone: boolean }> {
  try {
    const res = await fetchFn(
      `${pds}/xrpc/com.atproto.sync.getLatestCommit?did=${encodeURIComponent(did)}`,
    )
    if (!res.ok) {
      // Only an explicit "that repo is not here" invalidates the cached
      // endpoint. A bare 404 does not qualify: a PDS that simply doesn't route
      // getLatestCommit answers 404 for every repo it holds, and treating that
      // as a migration would discard a known-good endpoint on every sweep —
      // and, since probeSaidGone suppresses the cached fallback, strand the
      // repo as unresolved-pds through any PLC hiccup. 429/5xx are transient.
      const err = await res
        .json()
        .catch(() => null)
        .then((b) =>
          isObject(b) && typeof b.error === 'string' ? b.error : '',
        )
      // "Not here" and "not anywhere" need different handling. RepoNotFound
      // means this host doesn't hold the repo — it may have migrated, so
      // re-resolve. Deactivated/takendown/tombstoned means the account itself
      // is unavailable wherever it lives: re-resolving returns the same host
      // and walking it just spends a listRecords per collection to be told
      // the same thing, every retry cycle, at the head of every batch.
      const gone =
        res.status === 410 ||
        err === 'RepoDeactivated' ||
        err === 'RepoTakendown' ||
        err === 'AccountDeactivated'
      return {
        rev: null,
        repoMissing: gone || err === 'RepoNotFound',
        repoGone: gone,
      }
    }
    const body = await res.json().catch(() => null)
    if (isObject(body) && typeof body.rev === 'string' && body.rev) {
      return { rev: body.rev, repoMissing: false, repoGone: false }
    }
  } catch {
    /* ignore */
  }
  return { rev: null, repoMissing: false, repoGone: false }
}

// Backfill a single repo (handle or DID): its calendar events and, if present,
// its com.venuecms.event.extras artist sidecars. The repo-state cache keeps
// the sweep incremental: the DID→PDS resolution is reused across sweeps, and
// a repo whose latest commit rev matches the last complete walk's is skipped
// without touching listRecords at all.
export async function backfillRepo(
  handleOrDid: string,
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult> {
  const fetchFn = deps.fetchFn ?? timedFetch
  const plcUrl = deps.plcDirectoryUrl ?? DEFAULT_PLC
  const appViewUrl = deps.appViewUrl ?? DEFAULT_APPVIEW
  const collections = deps.eventCollections ?? eventCollections()
  const maxPages = deps.maxPages ?? DEFAULT_MAX_PAGES
  const writeEvents = deps.upsertEventsFn ?? upsertEvents
  const writeExtras = deps.upsertExtrasFn ?? upsertExtras
  const readUris = deps.loadEventUrisFn ?? loadEventUrisByDids
  const removeEvent = deps.deleteEventFn ?? deleteEvent
  const reconcileMax = deps.reconcileMax ?? DEFAULT_RECONCILE_MAX
  const readState = deps.getRepoStateFn ?? getRepoState
  const writeState = deps.setRepoStateFn ?? setRepoState
  const pdsTtlMs = deps.pdsTtlMs ?? DEFAULT_PDS_TTL_MS
  const cutoffMs = deps.cutoffMs ?? ingestCutoffMs(Date.now())

  const result: RepoBackfillResult = {
    repo: handleOrDid,
    did: null,
    events: 0,
    extras: 0,
    skipped: 0,
    removed: 0,
    complete: false,
  }

  // The worker's pickup check races the deadline; a repo claimed just under
  // it must not still pay the resolve/probe fetch chain (each bounded only
  // by the 10s fetch timeout) before the per-page checks start biting.
  if (deadlinePassed(deps.deadlineMs)) {
    result.error = 'deadline'
    return result
  }

  const did = await resolveDid(handleOrDid, fetchFn, appViewUrl)
  if (!did) {
    result.error = 'unresolved-did'
    return result
  }
  result.did = did

  const state: RepoState = await readState(did).catch(() => ({}))
  const nowMs = Date.now()

  // Probe the cached PDS first — but only while its resolution is fresh. A
  // migrated repo's old host can keep answering getLatestCommit with a
  // frozen rev indefinitely, so without the TTL the DID document would never
  // be consulted again and post-migration events would be invisible forever.
  // A probe that says the repo isn't on this host re-resolves immediately; a
  // transient probe failure keeps the cached endpoint and walks instead.
  let pds: string | null = null
  let pdsAt = state.pdsAt ?? 0
  let rev: string | null = null
  let probedPds: string | null = null
  let probeSaidGone = false
  // Did this walk read the DID document itself? The reconcile's host
  // confirmation skips its round trip when so. A flag rather than comparing
  // `pdsAt === nowMs`: the two clock readings are taken microseconds apart,
  // so a cached stamp can land on the same millisecond and read as "resolved
  // just now" when nothing was resolved at all.
  let resolvedThisWalk = false
  if (state.pds && nowMs - pdsAt < pdsTtlMs) {
    pds = state.pds
    probedPds = pds
    const probe = await latestCommitRev(pds, did, fetchFn)
    rev = probe.rev
    // An unavailable account is not a migration: stop here instead of
    // re-resolving to the same host and walking it per collection.
    if (probe.repoGone) {
      result.error = 'repo-unavailable'
      return result
    }
    if (probe.repoMissing) {
      pds = null
      probeSaidGone = true
    }
  }
  if (!pds) {
    const resolved = await resolvePds(did, fetchFn, plcUrl)
    if (resolved) {
      pds = resolved
      pdsAt = nowMs
      resolvedThisWalk = true
      // Skip the second probe when resolution landed on the host that just
      // answered (or just said the repo is gone) — the answer wouldn't change.
      if (pds !== probedPds) {
        const probe = await latestCommitRev(pds, did, fetchFn)
        if (probe.repoGone) {
          result.error = 'repo-unavailable'
          return result
        }
        rev = probe.rev
      }
    } else if (state.pds && !probeSaidGone) {
      // A PLC outage or rate-limit is no reason to drop a known-good endpoint
      // on the floor: keep walking the cached PDS and leave pdsAt untouched so
      // the re-resolution is retried on the next sweep. Only a probe that said
      // the repo is not on that host invalidates it — then there is nothing
      // left to fall back to.
      pds = state.pds
    } else {
      result.error = 'unresolved-pds'
      return result
    }
  }

  // Unchanged since the last complete walk: every record (events, extras,
  // presence) is covered by that walk, so there is nothing to re-pull. The
  // rev only ever comes from a probe made *before* its walk, so commits that
  // raced the walk surface as a rev change on the next sweep. The skip also
  // demands the walk fed the current store lineage (STORE_GENERATION): a rev
  // stamped by a pre-Postgres walk covers records that may exist in redis
  // alone, so it must not stand down the one walk that would seed them into
  // the store now serving reads.
  if (rev !== null && state.rev === rev && state.gen === STORE_GENERATION) {
    result.complete = true
    result.unchanged = true
    // One exception to "nothing to re-pull": a presence heal that failed on
    // the walk that stamped this rev. Retrying just that one getRecord keeps
    // the mirror reachable without re-walking the event history, and is why
    // the rev can be stamped despite a failed heal.
    const presenceDue = state.presenceFailed === true
    if (presenceDue) {
      result.presence = await healVenuePresence(pds, did, fetchFn)
    }
    const next: RepoState = { pds, pdsAt, rev, gen: STORE_GENERATION }
    if (result.presence === 'failed') next.presenceFailed = true
    if (
      state.pds !== pds ||
      state.pdsAt !== pdsAt ||
      presenceDue !== (next.presenceFailed === true)
    ) {
      await writeState(did, next).catch(() => undefined)
    }
    return result
  }

  // What the store already holds for this repo, read *before* the walk, so an
  // event *created* by a concurrent writer mid-walk is absent from the
  // snapshot and out of the reconcile's reach. An *update* to an
  // already-snapshotted URI is a different matter, and what rules that out is
  // the pipeline's ordering rather than this snapshot: ingestThenTrim runs the
  // firehose replay strictly before the walk and both inside the ingest lease,
  // and the only out-of-lease writers (cid write-back, presence) never touch
  // an event's dates. Were that ordering to change, a record re-dated back
  // into the horizon between the walk's read and these deletes would be
  // removed while live.
  //
  // A failed read is `null`, which stands the reconcile down: no snapshot
  // means no evidence that anything is stale.
  //
  // No `perDidLimit`, and specifically not one keyed to the reconcile cap:
  // that cap bounds how many events one walk may *remove*, not how many a
  // repo may *hold*. A repo with 10k indexed events and three withdrawn ones
  // is squarely within it, so truncating the snapshot at the cap would answer
  // the staleness question over an arbitrary subset of the 10k rather than
  // refusing — a reconcile that silently misses most of what it should see.
  // The VEN-862 cost that limit exists for is a per-request render paying for
  // an aggregator's 50k URIs; here one indexed query returning N URIs sits
  // beside the N listRecords rows this walk has already pulled over HTTP.
  //
  // The snapshot is horizon-filtered by the serving store on the same clock
  // the walk's own gate uses, so the two sides agree about which events are
  // in scope. On the no-db leg (bare local dev) the redis twin does not
  // filter, so a reconcile there may also sweep rows already behind the
  // horizon — which is the trim's verdict on them anyway, just sooner.
  //
  // Not read at all when the reconcile is switched off: the emergency stop has
  // to stop the work too, not just the deletions, or it leaves every walk
  // paying a per-repo query (a whole-zset scan on the no-db leg) for a result
  // nothing looks at.
  const storedBefore =
    reconcileMax > 0
      ? await readUris([did])
          .then((byDid) => byDid.get(did) ?? [])
          .catch(() => null)
      : null

  let anyFailed = false
  // Rkeys this walk ingested (any collection) — what the sidecar pass checks
  // a same-repo extras target against, since extras are keyed by (did, rkey).
  const ingested = new Set<string>()
  // The same set as URIs, which is the identity the reconcile and the store
  // both key on. Kept alongside rather than derived from `ingested`: an rkey
  // can be indexed under more than one collection, so rebuilding URIs from
  // rkeys would invent twins the walk never saw.
  const indexedUris = new Set<string>()
  // Collections this walk is willing to judge: the ones that named at least
  // one record. "It told us about nothing" is the signature of a host that
  // cannot answer for a collection it nonetheless 200s about, not of a venue
  // that deleted its whole catalogue — and the two are indistinguishable from
  // the records alone, so the reconcile declines the ambiguous case (those
  // events still age out on the horizon). Tracked per collection, not per
  // repo: a PDS that serves one of the configured collections correctly and
  // 200s an empty list for the other would otherwise clear every stored event
  // in the latter on the strength of the former's answer.
  const affirmedCollections = new Set<string>()
  const batch: VenueEvent[] = []
  for (const collection of collections) {
    // Stage-level deadline check, same contract as the per-page one: without
    // it, a repo picked up just under the deadline still pays the resolve/
    // probe chain plus one walk per collection, and the overshoot is what
    // eats the margin the trim and status report need.
    if (deadlinePassed(deps.deadlineMs)) {
      anyFailed = true
      break
    }
    const { records, failed } = await listAllRecords(
      pds,
      did,
      collection,
      fetchFn,
      {
        maxPages,
        deadlineMs: deps.deadlineMs,
        // Strict verdict: this walk's `failed` is what gates the reconcile, so
        // a page that handed back a cursor with no rows must read as a partial
        // list and not as the end of one.
        emptyPageIsPartial: true,
      },
    )
    // A failed read may be partial: keep what we got, but leave the repo
    // marked incomplete so the sweep stamps it on the retry horizon.
    if (failed) anyFailed = true
    if (records.length) affirmedCollections.add(collection)
    for (const rec of records) {
      const event = toEvent(
        collection,
        did,
        rkeyFromUri(rec.uri),
        rec.cid,
        rec.value,
      )
      if (!event) continue
      // Horizon gate: a repo's history can span years, but only events still
      // live or within the max-age window are worth indexing.
      if (!withinIngestHorizon(event, cutoffMs)) {
        result.skipped++
        continue
      }
      batch.push(event)
    }
  }
  if (batch.length) {
    try {
      // One batched store write for the whole walk (internally chunked)
      // instead of a round trip per record.
      await writeEvents(batch)
      result.events += batch.length
    } catch {
      // A failed store write loses the walk's tail; the retry horizon
      // re-pulls the repo rather than stamping it fully synced.
      anyFailed = true
    }
    // The sidecar pass resolves against the whole batch either way: the write
    // is chunked and non-atomic, so a rejection can still have committed most
    // of it, and keying off the failure would drop every sidecar in the repo
    // including those whose events did land. A sidecar written for an event
    // that did not land is transient — anyFailed puts the repo on the retry
    // horizon, and that walk ingests the event.
    for (const event of batch) {
      ingested.add(event.rkey)
      indexedUris.add(event.uri)
    }
  }

  const { records: extras, failed: extrasFailed } = await listAllRecords(
    pds,
    did,
    EXTRAS_COLLECTION,
    fetchFn,
    // Lenient verdict here, unlike the event walks above: the reconcile never
    // judges the sidecar collection (only collections the event loop affirmed
    // can hold a stale URI), so strictness would buy nothing — while this
    // walk's `failed` does gate the reconcile, so one odd empty-page answer
    // for a collection almost no repo even has would put the repo on the
    // retry horizon forever and keep the reconcile from ever running for it.
    { maxPages, deadlineMs: deps.deadlineMs },
  )
  if (extrasFailed) anyFailed = true
  for (const rec of extras) {
    const target = extrasTarget(did, rkeyFromUri(rec.uri), rec.value)
    if (!target) continue
    // A sidecar for an event the horizon just skipped must not be written:
    // extras keys are only ever reclaimed alongside an indexed event, so it
    // would be a permanent orphan re-created on every sweep. A same-repo
    // target resolves against this walk's ingested rkeys; a cross-repo
    // strong ref can't be checked against this repo's walk and passes
    // through.
    if (target.did === did && !ingested.has(target.rkey)) continue
    const sidecar = toExtras(rec.value, did, target)
    try {
      await writeExtras(target, sidecar)
      // An empty sidecar is a delete of the extras, not a synced sidecar —
      // it must not inflate the extras count in cron output. Judged on the
      // whole unit, since a venue name alone is a sidecar worth keeping.
      if (hasExtras(sidecar)) result.extras++
    } catch {
      // Same reasoning as a failed event write: with the rev-skip in place, a
      // swallowed sidecar failure would be stamped as a complete walk and the
      // lost artists would never be retried until the repo publishes again.
      anyFailed = true
    }
  }

  // Reconcile before the presence heal and the rev stamp: a complete walk is
  // this repo's authoritative current state, so whatever the store still
  // holds that the walk did not re-affirm has to go (see reconcileRepo).
  //
  // A walk that removed anything is reported incomplete — not because the
  // read was partial, but so the rev is not stamped over a reconcile that no
  // second read has corroborated. Demoted, the repo lands on the failure
  // retry horizon, and because the walk is additive for every record the PDS
  // does list, the next one re-indexes whatever a *transient* bad answer took
  // (a flaky short page, a host that recovered). A correct removal costs one
  // extra walk; a transiently wrong one heals in minutes instead of never.
  //
  // What this does NOT cover, and nothing here can: a host that truncates
  // *persistently* — a short page with no cursor, which is byte-identical to
  // the end of a collection — answers every re-read the same way, so the
  // second walk agrees with the first and stamps. listRecords exposes no
  // record count to check a list length against, so a single-source reconcile
  // cannot tell that apart from a venue withdrawing those records. The
  // reconcile cap plus its warning is the bound on that case, not this
  // demotion.
  // `rev !== null` is the third gate, alongside a complete read and a
  // snapshot: it means getLatestCommit answered, so the walked host at least
  // claims to hold this repo. It rules out the two paths that walk an
  // endpoint nothing affirmed — a transient probe failure, and the PLC-outage
  // fallback to a TTL-expired cached `state.pds`.
  //
  // What a rev alone does NOT establish is that this host is the one the DID
  // document names: a migrated repo's abandoned host can keep serving the old
  // repo at a frozen rev (the very reason pdsTtlMs exists), and for up to
  // that TTL the cached-endpoint path never consults PLC. Its record list
  // would read as the venue having withdrawn every event published since the
  // migration. So confirmPds below re-resolves the DID document — but only
  // once the reconcile has a non-empty, under-cap removal set in hand, which
  // keeps the extra request off every walk and on the few that would delete.
  if (!anyFailed && storedBefore && rev !== null) {
    const removal = await reconcileRepo({
      did,
      storedUris: storedBefore,
      indexedUris,
      collections: affirmedCollections,
      removeEvent,
      max: reconcileMax,
      budget: deps.reconcileBudget,
      deadlineMs: deps.deadlineMs,
      // Already resolved from the DID document on this walk — no second
      // round trip to learn what we just read.
      confirmPds: resolvedThisWalk
        ? async () => 'confirmed'
        : async () => {
            const resolved = await resolvePds(did, fetchFn, plcUrl)
            if (resolved === null) return 'unknown'
            return resolved === pds ? 'confirmed' : 'moved'
          },
    })
    result.removed = removal.removed
    if (removal.failed || removal.removed > 0) anyFailed = true
    // A host the DID document no longer names must not stay cached: without
    // this the next walk probes the same abandoned endpoint and refuses
    // again, every sweep, until the TTL lapses. Only an answered resolution
    // that named someone else invalidates it — a PLC outage ('unknown') is no
    // reason to drop a known-good endpoint, the same rule the resolve
    // fallback above follows.
    if (removal.pds === 'moved') pdsAt = 0
  }

  // Past the deadline the heal's getRecord is overshoot like any other
  // fetch; 'failed' puts it on the unchanged-skip retry path (see the
  // presenceDue read above) rather than waiting a full resync.
  result.presence = deadlinePassed(deps.deadlineMs)
    ? 'failed'
    : await healVenuePresence(pds, did, fetchFn)

  result.complete = !anyFailed
  // The rev is only stamped after a complete walk (a partial one hasn't seen
  // everything up to that rev); the PDS endpoint is cached either way. A
  // complete walk whose rev probe failed keeps the previous rev: the walk
  // superset-covers that older rev, so a later matching probe still means
  // nothing newer to pull. A failed presence heal does *not* block the stamp
  // — a repo with a permanently unreadable presence record (oversized,
  // malformed, a PDS that always rejects getRecord) would otherwise re-walk
  // its whole event history on every sweep forever. It is recorded instead,
  // and the unchanged-skip retries that one read on the next sweep.
  const next: RepoState = {
    pds,
    pdsAt,
    rev: result.complete ? (rev ?? state.rev) : state.rev,
    // A complete walk fed every record through the dual-write, so its skip is
    // sound for the current lineage; a partial walk keeps the old pair.
    gen: result.complete ? STORE_GENERATION : state.gen,
  }
  if (result.presence === 'failed') next.presenceFailed = true
  await writeState(did, next).catch(() => undefined)
  return result
}

// Whether the host a walk read from is still the repo's home, per the DID
// document: 'confirmed' it is, 'moved' it demonstrably is not, 'unknown' the
// identity lookup could not say. The three are kept distinct because they
// want different handling — only 'moved' may invalidate a cached endpoint.
type PdsVerdict = 'confirmed' | 'moved' | 'unknown'

// Which of a repo's indexed URIs a complete walk has stopped vouching for.
//
// Scoped to the collections the walk is willing to judge — the ones that
// answered with at least one record. Everything else is a collection the walk
// either never asked about (the deployment no longer configures it) or got no
// usable answer for, and in both cases "absent from the walk" carries no
// information about whether the record is still published.
export function staleEventUris(
  storedUris: Iterable<string>,
  indexedUris: ReadonlySet<string>,
  affirmedCollections: ReadonlySet<string>,
): string[] {
  const stale: string[] = []
  for (const uri of storedUris) {
    if (indexedUris.has(uri)) continue
    const id = parseAtUri(uri)
    if (!id || !affirmedCollections.has(id.collection)) continue
    stale.push(uri)
  }
  return stale
}

// Make the store's view of one repo match the walk's (VEN-982).
//
// The listRecords walk used to be additive: it upserted what it read and
// removed nothing, so the only path by which an event ever left the store was
// a firehose delete op or the horizon trim. That leaves three ways an update
// fails to land, all of them invisible:
//
//   1. A record deleted (or unpublished) at the PDS keeps serving. Jetstream
//      carries the delete, but only for ~24h and only while the pipeline is
//      up — anything committed during an outage longer than that retention is
//      gone for good, and the walk that follows cannot tell.
//   2. An update that re-dates an event out of the ingest horizon is counted
//      `skipped` while the stale in-horizon copy keeps serving. applyCommit
//      evicts for exactly this case on the firehose path; the walk did not.
//   3. An update that makes a record unparseable leaves the previous version
//      indexed, because `toEvent` returning null is a `continue`.
//
// In all three the trim is the only backstop, and it can only reach an event
// once the event's *own* date ages past the horizon — months away for a
// cancelled future show, which is precisely the case a viewer notices.
//
// Removals go through the same deleteEvent the firehose path uses, so index
// bookkeeping and the (did, rkey) sidecar reclaim rule stay in one place.
// Failures are collected rather than thrown: a partial reconcile is still
// progress, and the caller demotes the walk so the next one finishes the job.
//
// Two accepted costs of reusing deleteEvent, both deliberate:
//
// It also drops the event's members from the social-activity log, which is
// redis-only and rebuilt from nothing but ~24h-retention firehose commits. A
// correct removal should take them (the event is gone); a wrong one loses
// viewer-visible activity that re-walking cannot restore, unlike the event
// bodies. That is the sharpest edge of the caller's re-verification rule, not
// an argument for a second delete path — forking the semantics is how the
// walk and the firehose drift apart.
//
// And it is per-URI: each removal pays a full social-log read plus a redis
// MULTI plus a Postgres transaction, where the trim's removeIndexed batches
// exactly those reads across many URIs. The deadline check in the loop below
// is what makes that affordable rather than a budget risk — removals stop at
// the sweep deadline like every other stage, so they can cost the run
// latency but never its trim or status report, and an interrupted reconcile
// resumes on the next sweep (the repo stays unstamped and sorts stalest).
// If the generation-3 convergence sweep proves slow in practice, a batched
// store writer is the fix, not a smaller cap.
async function reconcileRepo(args: {
  did: string
  storedUris: string[]
  indexedUris: ReadonlySet<string>
  collections: ReadonlySet<string>
  removeEvent: typeof deleteEvent
  max: number
  budget?: ReconcileBudget
  deadlineMs?: number
  // Is the host this walk read from still the one the DID document names?
  // Deliberately a thunk, not a boolean: it costs a PLC round trip, and only
  // a walk that actually has removals to make should pay it.
  confirmPds: () => Promise<PdsVerdict>
}): Promise<{ removed: number; failed: boolean; pds?: PdsVerdict }> {
  if (args.max <= 0) return { removed: 0, failed: false }
  const stale = staleEventUris(
    args.storedUris,
    args.indexedUris,
    args.collections,
  )
  if (!stale.length) return { removed: 0, failed: false }
  if (stale.length > args.max) {
    // Loud, because the alternative reading of this state — the repo really
    // did drop that many events — is one a human should confirm rather than
    // one a sweep should act on unprompted.
    //
    // Reported as a failure so the repo lands on the retry horizon instead of
    // being stamped. A refusal that stamped the rev would seal the repo
    // behind the unchanged-skip: raising BACKFILL_RECONCILE_MAX in response to
    // the warning would then do nothing until the venue happened to commit
    // again, which is the opposite of what an operator reading this line is
    // about to try. Re-walking one anomalous repo each sweep is the cost, and
    // the backdated failure stamp already keeps such repos from monopolising
    // the batch head.
    console.warn(
      `[backfill] reconcile refused for ${args.did}: ${stale.length} stale events exceeds cap ${args.max}`,
    )
    return { removed: 0, failed: true }
  }
  // The same refusal against the sweep's shared pool, all-or-nothing per repo
  // like the per-repo cap — which keeps the two caps' semantics identical and
  // pairs with the caller's demote rule: the repo is not stamped, so the next
  // sweep, drawing on a fresh pool, reconciles it then.
  //
  // The pool is *reserved* here, in one synchronous step, not spent per
  // removal. Repos are walked by concurrent workers, so a check now and a
  // decrement after the first await would let every worker read the same
  // remaining count and collectively overspend it — which is precisely the
  // many-repos-one-truncating-host case the pool exists to bound. Reserving
  // synchronously is atomic on this single thread; whatever the removals do
  // not use is handed back below.
  const budget = args.budget
  if (budget) {
    if (stale.length > budget.remaining) {
      console.warn(
        `[backfill] reconcile deferred for ${args.did}: ${stale.length} stale events exceeds this sweep's remaining budget ${budget.remaining}`,
      )
      return { removed: 0, failed: true }
    }
    budget.remaining -= stale.length
  }
  const refund = (removed: number) => {
    if (budget) budget.remaining += stale.length - removed
  }

  // Last gate before anything is deleted, and the only one that costs a
  // request — hence its position, after the cheap set arithmetic has found
  // something worth deleting.
  const pds = await args.confirmPds()
  if (pds !== 'confirmed') {
    console.warn(
      `[backfill] reconcile refused for ${args.did}: walked host is ${pds === 'moved' ? 'not the one the DID document names' : 'unconfirmed (identity lookup failed)'}`,
    )
    refund(0)
    return { removed: 0, failed: true, pds }
  }
  let removed = 0
  let failed = false
  for (const uri of stale) {
    // Every other I/O stage of the walk checks the sweep deadline, and this
    // one is the most expensive per item: each removal is a social-log read
    // plus a redis multi plus a Postgres transaction, up to `max` of them, on
    // every one of the concurrent workers. Run past the deadline it would be
    // the cron's status report and trim that paid, and a run killed mid-loop
    // never reaches writeState at all. Stopping is reported as a failure so
    // the repo retries rather than being stamped over a half-done reconcile.
    if (deadlinePassed(args.deadlineMs)) {
      failed = true
      break
    }
    try {
      await args.removeEvent(uri)
      removed++
    } catch {
      failed = true
    }
  }
  // Hand back what the reservation did not spend — a deadline stop or a run
  // of failed deletes must not consume the rest of the sweep's pool.
  refund(removed)
  if (removed) {
    console.log(`[backfill] reconciled ${args.did}: removed ${removed}`)
  }
  return { removed, failed }
}

// A claim written through this app is bounded by PRESENCE_FIELD_MAX, but the
// heal reads arbitrary third-party repos: an oversized record must not be
// pumped into the shared presence hash (and from there into every venue-page
// SSR payload). Legitimate records are well under 2 KB.
const PRESENCE_MIRROR_MAX_BYTES = 8 * 1024

// Presence heal (VEN-843): jetstream only mirrors events.atoll.venue.profile
// while it is connected, so a claim published while the app was down never
// reaches redis until the venue re-saves. The heal is upsert-only: a found
// self record refreshes the mirror, while absence and failures write nothing
// — deletes stay the firehose's job, so a stale PLC document, a lagging PDS,
// or a sweep racing a fresh claim can never erase a live claim. It runs after
// the record walks and reads right before it writes (one getRecord), keeping
// the clobber window against a concurrent firehose delete or edit to a single
// round trip. The outcome stays out of `complete`: a flaky presence read must
// not demote the repo to the failure-retry horizon and re-walk its whole
// event history; a missed heal waits for the repo's next resync.
async function healVenuePresence(
  pds: string,
  did: string,
  fetchFn: FetchLike,
): Promise<'synced' | 'absent' | 'failed'> {
  const params = new URLSearchParams({
    repo: did,
    collection: VENUE_PROFILE_COLLECTION,
    rkey: VENUE_PROFILE_RKEY,
  })
  let res
  try {
    res = await fetchFn(
      `${pds}/xrpc/com.atproto.repo.getRecord?${params.toString()}`,
    )
  } catch {
    return 'failed'
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    // A missing record arrives as 400 RecordNotFound from reference PDSes
    // and as 404 through some proxies. The heal never acts on absence, so
    // the absent/failed split is advisory and coarse status checks suffice.
    return res.status === 400 || res.status === 404 ? 'absent' : 'failed'
  }
  if (!isObject(body) || !isObject(body.value)) return 'failed'
  const json = JSON.stringify(body.value)
  if (json.length > PRESENCE_MIRROR_MAX_BYTES) return 'failed'
  try {
    await setVenuePresence(did, json)
    return 'synced'
  } catch {
    return 'failed'
  }
}

const BACKFILL_CONCURRENCY = 4

// Backfill many repos with bounded concurrency, tolerating per-repo failures.
// Sequential backfill made cron latency O(n) in the repo count; a small worker
// pool overlaps the I/O-bound resolve/listRecords chains without hammering
// PDSes. Results keep input order (minus dedup) via index assignment.
export async function backfillRepos(
  handlesOrDids: string[],
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult[]> {
  const seen = new Set<string>()
  const queue: string[] = []
  for (const id of handlesOrDids) {
    const key = id.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    queue.push(key)
  }

  const results: RepoBackfillResult[] = new Array(queue.length)
  let next = 0
  const worker = async () => {
    while (next < queue.length) {
      if (deadlinePassed(deps.deadlineMs)) {
        return
      }
      const idx = next++
      const key = queue[idx]
      try {
        results[idx] = await backfillRepo(key, deps)
      } catch (err) {
        results[idx] = {
          repo: key,
          did: null,
          events: 0,
          extras: 0,
          skipped: 0,
          removed: 0,
          complete: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
      try {
        await deps.onResult?.(results[idx])
      } catch {
        /* progress reporting must not fail the batch */
      }
    }
  }

  const workers = Math.min(BACKFILL_CONCURRENCY, queue.length)
  await Promise.all(Array.from({ length: workers }, () => worker()))
  // Claimed indices are a dense prefix (the deadline check precedes next++,
  // and every claimed index is assigned before its worker loops), so the
  // attempted repos are exactly results[0..next): a deadline stop just
  // shortens the report to what was walked, in input order.
  return results.slice(0, next)
}

// Optional env seeds. Discovery via the relay's listReposByCollection makes
// these unnecessary for coverage; they remain as a way to prioritize repos the
// deployment especially cares about (seeds are always eligible on cold loads).
export function seedDids(): string[] {
  return parseCsvList(process.env.VENUE_SEED_DIDS)
}

const DEFAULT_RESYNC_MS = envNumber(
  process.env.BACKFILL_RESYNC_MS,
  6 * 60 * 60 * 1000,
)
const DEFAULT_BATCH_SIZE = envNumber(process.env.BACKFILL_BATCH_SIZE, 50)
const DEFAULT_FAILURE_RETRY_MS = envNumber(
  process.env.BACKFILL_RETRY_MS,
  15 * 60 * 1000,
)

// Pick which repos a sweep should backfill now: anything never synced or whose
// last sync is older than resyncMs, stalest first, capped at batchSize so a
// single cron run stays within serverless time limits. Never-synced repos sort
// first, so a newly discovered publisher is picked up on the next sweep.
export function selectReposToSync(
  repos: string[],
  syncTimes: Record<string, number>,
  nowMs: number,
  resyncMs: number = DEFAULT_RESYNC_MS,
  batchSize: number = DEFAULT_BATCH_SIZE,
): string[] {
  const due = repos.filter(
    (repo) =>
      !Object.hasOwn(syncTimes, repo) || nowMs - syncTimes[repo] >= resyncMs,
  )
  due.sort((a, b) => (syncTimes[a] ?? 0) - (syncTimes[b] ?? 0))
  return due.slice(0, Math.max(0, batchSize))
}

export type SweepDeps = BackfillDeps & {
  // Scheduling clock for due-selection and sync stamps; intentionally not
  // the ingest horizon's clock (see BackfillDeps.cutoffMs).
  nowMs?: number
  resyncMs?: number
  batchSize?: number
  failureRetryMs?: number
  getRepoSweepCandidatesFn?: typeof getRepoSweepCandidates
  getRepoStatesFn?: typeof getRepoStates
  markRepoSyncedFn?: typeof markRepoSynced
}

// Backfill the due slice of seeds plus every known repo (firehose- or
// relay-discovered). Repos synced recently are skipped; successful syncs are
// stamped so the next sweep moves on to the remaining backlog.
export async function backfillDueRepos(
  deps: SweepDeps = {},
): Promise<RepoBackfillResult[]> {
  const readCandidates = deps.getRepoSweepCandidatesFn ?? getRepoSweepCandidates
  const writeSyncTime = deps.markRepoSyncedFn ?? markRepoSynced
  const nowMs = deps.nowMs ?? Date.now()
  const resyncMs = deps.resyncMs ?? DEFAULT_RESYNC_MS
  const failureRetryMs = deps.failureRetryMs ?? DEFAULT_FAILURE_RETRY_MS

  const readStates = deps.getRepoStatesFn ?? getRepoStates

  const seeds = seedDids()
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
  const candidates = await readCandidates(
    seeds,
    nowMs - resyncMs,
    batchSize,
  ).catch((error) => {
    // Degrades to the seeds alone, which otherwise looks like nothing being due.
    console.error('[backfill] sweep candidate read failed', error)
    return []
  })
  const syncTimes: Record<string, number> = {}
  for (const { did, syncedAtMs } of candidates) {
    if (syncedAtMs !== undefined) syncTimes[did] = syncedAtMs
  }
  // Seeds lead the union: among never-synced repos the stable sort preserves
  // this order, so seeds win batch slots on a cold store. Both sources are
  // already trimmed and non-empty; the Set only removes seed/known overlap.
  const due = selectReposToSync(
    [...new Set([...seeds, ...candidates.map((c) => c.did)])],
    syncTimes,
    nowMs,
    resyncMs,
    batchSize,
  )

  // One HMGET for the batch, after selection — the repo-state hash grows with
  // network-wide discovery, so reading all of it to answer at most batchSize
  // lookups would make the sweep's fixed cost scale with the whole network.
  // Keeping it off the workers' critical path still saves a per-repo HGET. A
  // failed read degrades to no cache (every repo walks), never to a skip; a
  // handle-form seed degrades the same way, since state is keyed by the DID
  // it resolves to and the walk is what resolves it.
  const noStates: Record<string, RepoState> = {}
  const repoStates = await readStates(
    due.filter((repo) => repo.startsWith('did:')),
  ).catch(() => noStates)

  // A failed or partial repo is stamped on a shorter retry horizon instead of
  // not at all: an unstamped repo sorts stalest forever, so a handful of
  // permanently unresolvable DIDs (inevitable in a network-wide sweep) would
  // occupy every batch head and starve the healthy backlog. The horizon is
  // encoded by backdating the stamp, so it is interpreted against the
  // resyncMs in force at read time — changing BACKFILL_RESYNC_MS shifts
  // pending retries once, then self-heals on the next sweep.
  const failureStampMs = nowMs - Math.max(0, resyncMs - failureRetryMs)

  // Stamp inside the worker, as each repo completes, keyed by both the input
  // id and the resolved DID: progress survives a mid-batch timeout, and a repo
  // reachable as both handle and DID is recognized under either key. Failures
  // here are swallowed by backfillRepos's catch around onResult.
  const results = await backfillRepos(due, {
    ...deps,
    // One pool for the whole sweep, so a truncating host shared by many repos
    // cannot spend each repo's cap in turn. A caller that supplied its own
    // budget keeps it.
    reconcileBudget: deps.reconcileBudget ?? {
      remaining: DEFAULT_RECONCILE_SWEEP_MAX,
    },
    getRepoStateFn:
      deps.getRepoStateFn ?? (async (did) => repoStates[did] ?? {}),
    onResult: async (result) => {
      const stampMs = !result.error && result.complete ? nowMs : failureStampMs
      const stamps = [writeSyncTime(result.repo, stampMs)]
      if (result.did && result.did !== result.repo) {
        stamps.push(writeSyncTime(result.did, stampMs))
      }
      await Promise.all(stamps)
    },
  })

  // The sweep's own line in the log. runBackfill discards these results and
  // the cron's status JSON has no field for them, so without this the only
  // trace of the one pass that *deletes* would be per-repo lines scattered
  // through a tick's output — and none at all for a tick that removed
  // nothing, which is the normal case a human needs to be able to confirm.
  const removed = results.reduce((n, r) => n + r.removed, 0)
  if (removed) {
    const repos = results.filter((r) => r.removed > 0).length
    console.log(
      `[backfill] sweep removed ${removed} stale events across ${repos} repos`,
    )
  }
  return results
}

// Register the seed DIDs into the store's known-repo set so later runs pick
// them up via discovery too. One batched SADD per trigger; the write is
// idempotent in redis, so no process-level guard — a guard pinned to the
// lambda's lifetime would keep this a no-op after a store flush/eviction and
// silently drop the seeds from the known-repo set until a restart.
export async function registerSeedDids(): Promise<void> {
  await addKnownRepos(seedDids().filter((did) => did.startsWith('did:')))
}

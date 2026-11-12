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

// Direct-from-PDS backfill: jetstream only carries a repo's commits while the
// firehose is replaying them and drops anything older than its ~24h retention,
// so events published outside a replay window never surface from it.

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
  eventCollections?: string[]
  maxPages?: number
  // Ingest horizon floor (ms since epoch). Deliberately separate from the
  // sweep's scheduling clock (SweepDeps.nowMs), so shifting when repos are due
  // can never shift which events are accepted.
  cutoffMs?: number
  upsertEventsFn?: typeof upsertEvents
  upsertExtrasFn?: typeof upsertExtras
  loadEventUrisFn?: typeof loadEventUrisByDids
  deleteEventFn?: typeof deleteEvent
  reconcileMax?: number
  // Shared removal budget for a whole sweep; absent means unbounded.
  reconcileBudget?: ReconcileBudget
  getRepoStateFn?: typeof getRepoState
  setRepoStateFn?: typeof setRepoState
  // How long a cached DID→PDS resolution is trusted before the DID document is
  // consulted again (bounds how long a repo migration can go unnoticed).
  pdsTtlMs?: number
  // Called as each repo finishes, so progress survives a mid-batch timeout.
  onResult?: (result: RepoBackfillResult) => Promise<void> | void
  // Instant after which workers stop picking up repos. In-flight repos finish
  // and stamp; the unwalked tail stays unstamped and leads the next sweep.
  deadlineMs?: number
}

export type RepoBackfillResult = {
  repo: string
  did: string | null
  events: number
  extras: number
  // Parsed fine but fell outside the ingest horizon.
  skipped: number
  // Indexed events this walk removed because it no longer re-affirmed them.
  removed: number
  // Every walk finished without a fetch failure; excludes the presence heal.
  complete: boolean
  // Walk skipped: latest commit rev matches the last complete walk's.
  unchanged?: boolean
  // Unset when the repo never resolved.
  presence?: 'synced' | 'absent' | 'failed'
  error?: string
}

const DEFAULT_PLC = process.env.PLC_DIRECTORY_URL ?? 'https://plc.directory'
// Exported so every appview caller reroutes together under ATPROTO_APPVIEW_URL.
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
// this many of a repo's indexed events removes none and warns instead. What it
// defends against is a PDS answering a truncated record list as a complete one,
// which no `failed` check can detect.
//
// `BACKFILL_RECONCILE_MAX=0` turns the reconcile off, and exactly zero is the
// spelling: envNumber rejects a negative and hands back this default instead.
const DEFAULT_RECONCILE_MAX = envNumber(process.env.BACKFILL_RECONCILE_MAX, 500)

// The same bound for a whole sweep. The per-repo cap is no defence when the
// truncating host is shared: hundreds of repos each sit comfortably under it
// while collectively losing thousands of events, plus social-activity members a
// re-walk cannot bring back.
const DEFAULT_RECONCILE_SWEEP_MAX = envNumber(
  process.env.BACKFILL_RECONCILE_SWEEP_MAX,
  2_000,
)

export type ReconcileBudget = { remaining: number }

// Backfill and discovery talk to arbitrary third-party PDSes; without a
// timeout one hung socket holds a worker slot until the platform kills it.
export const timedFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })

// Walk a cursor-paginated XRPC list endpoint. `failed` distinguishes a
// fetch/HTTP/parse failure — or hitting the page cap with a cursor still
// pending — from pagination simply ending, so a partial read is never stamped
// as a complete one.
export type WalkLimits = {
  maxPages?: number
  deadlineMs?: number
  // Treat a page that returned no rows while handing back a cursor as a partial
  // read rather than the end of the list. Only the repo walk wants this, since
  // its completeness licenses the reconcile to delete; the relay and feed walks
  // may legitimately page past a filtered-out batch.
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
    // The page cap bounds request count but not wall-clock, so check the
    // deadline per page to cap the overshoot at one page.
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
    if (!cursor) return { rows, failed: false }
    // listRecords derives its cursor from the last record returned, so no
    // well-behaved host answers with a cursor and no rows; a truncating proxy or
    // an error body served as 200 does. The loop breaks either way — only the
    // verdict is the caller's choice.
    if (pageRows.length === 0) {
      if (limits.emptyPageIsPartial !== true) return { rows, failed: false }
      // Permanent for a host that emits a cursor unconditionally: the repo is
      // never stamped, re-walks at the head of every batch, and has its
      // reconcile disabled. One line names the repo to look at.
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

export function deadlinePassed(deadlineMs: number | undefined): boolean {
  return deadlineMs !== undefined && Date.now() >= deadlineMs
}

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
    // did:web spec: ':' separates path segments, each then percent-decoded,
    // which turns an encoded port (`%3A3000`) back into `:`.
    const segments = host.split(':').map((seg) => decodeURIComponent(seg))
    if (segments.length === 1) {
      return `https://${segments[0]}/.well-known/did.json`
    }
    return `https://${segments.join('/')}/did.json`
  }
  return null
}

// Fetch every record in a collection, following listRecords pagination. The
// empty-page verdict is the caller's (see WalkLimits).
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

// Current repo rev. `repoMissing` separates "this host does not have the repo"
// (4xx — re-resolve the PDS) from a transient failure (keep the cached endpoint
// and fall back to a full walk).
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
      // A bare 404 does not invalidate the cached endpoint: a PDS that simply
      // doesn't route getLatestCommit answers 404 for every repo it holds.
      const err = await res
        .json()
        .catch(() => null)
        .then((b) =>
          isObject(b) && typeof b.error === 'string' ? b.error : '',
        )
      // RepoNotFound means this host doesn't hold the repo — it may have
      // migrated, so re-resolve. Deactivated/takendown/tombstoned means the
      // account is unavailable wherever it lives, so don't.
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

// Backfill a single repo (handle or DID): its calendar events and any
// com.venuecms.event.extras artist sidecars. A repo whose latest commit rev
// matches the last complete walk's is skipped without touching listRecords.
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

  // A repo claimed just under the deadline must not still pay the
  // resolve/probe fetch chain before the per-page checks start biting.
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

  // Probe the cached PDS first, but only while its resolution is fresh: a
  // migrated repo's old host can keep answering getLatestCommit with a frozen
  // rev indefinitely, so without the TTL the DID document is never re-read.
  let pds: string | null = null
  let pdsAt = state.pdsAt ?? 0
  let rev: string | null = null
  let probedPds: string | null = null
  let probeSaidGone = false
  // A flag rather than comparing `pdsAt === nowMs`: the two clock readings are
  // taken microseconds apart, so a cached stamp can land on the same
  // millisecond and read as "resolved just now".
  let resolvedThisWalk = false
  if (state.pds && nowMs - pdsAt < pdsTtlMs) {
    pds = state.pds
    probedPds = pds
    const probe = await latestCommitRev(pds, did, fetchFn)
    rev = probe.rev
    // An unavailable account is not a migration.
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
      // answered — the answer wouldn't change.
      if (pds !== probedPds) {
        const probe = await latestCommitRev(pds, did, fetchFn)
        if (probe.repoGone) {
          result.error = 'repo-unavailable'
          return result
        }
        rev = probe.rev
      }
    } else if (state.pds && !probeSaidGone) {
      // A PLC outage is no reason to drop a known-good endpoint: keep walking
      // the cached PDS and leave pdsAt untouched so re-resolution is retried.
      pds = state.pds
    } else {
      result.error = 'unresolved-pds'
      return result
    }
  }

  // Unchanged since the last complete walk, so there is nothing to re-pull. The
  // rev always comes from a probe made *before* its walk, so commits that raced
  // the walk surface on the next sweep. The skip also demands the walk fed the
  // current store lineage (STORE_GENERATION).
  if (rev !== null && state.rev === rev && state.gen === STORE_GENERATION) {
    result.complete = true
    result.unchanged = true
    // One exception: a presence heal that failed on the walk that stamped this
    // rev. Retrying that one getRecord beats re-walking the event history.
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
  // event created by a concurrent writer mid-walk is out of the reconcile's
  // reach. A failed read is `null`, which stands the reconcile down. Not read at
  // all when the reconcile is off, so the emergency stop also stops the work.
  const storedBefore =
    reconcileMax > 0
      ? await readUris([did])
          .then((byDid) => byDid.get(did) ?? [])
          .catch(() => null)
      : null

  let anyFailed = false
  // Rkeys this walk ingested (any collection); extras are keyed by (did, rkey).
  const ingested = new Set<string>()
  // Kept alongside rather than derived from `ingested`: an rkey can be indexed
  // under more than one collection, so rebuilding URIs would invent twins.
  const indexedUris = new Set<string>()
  // Collections this walk is willing to judge: the ones that named at least one
  // record. An empty answer is indistinguishable from a host that cannot serve a
  // collection it nonetheless 200s about, so the reconcile declines it.
  const affirmedCollections = new Set<string>()
  const batch: VenueEvent[] = []
  for (const collection of collections) {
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
        emptyPageIsPartial: true,
      },
    )
    // A failed read may be partial: keep what we got, but leave the repo
    // incomplete so the sweep stamps it on the retry horizon.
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
      if (!withinIngestHorizon(event, cutoffMs)) {
        result.skipped++
        continue
      }
      batch.push(event)
    }
  }
  if (batch.length) {
    try {
      await writeEvents(batch)
      result.events += batch.length
    } catch {
      anyFailed = true
    }
    // Sidecars resolve against the whole batch even after a failure: the write
    // is chunked and non-atomic, so a rejection can still have committed most
    // of it.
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
    // Lenient verdict, unlike the event walks: the reconcile never judges the
    // sidecar collection, so strictness would only strand repos on the retry
    // horizon.
    { maxPages, deadlineMs: deps.deadlineMs },
  )
  if (extrasFailed) anyFailed = true
  for (const rec of extras) {
    const target = extrasTarget(did, rkeyFromUri(rec.uri), rec.value)
    if (!target) continue
    // A sidecar for an event the horizon skipped would be a permanent orphan:
    // extras keys are only reclaimed alongside an indexed event. A cross-repo
    // strong ref can't be checked against this walk and passes through.
    if (target.did === did && !ingested.has(target.rkey)) continue
    const sidecar = toExtras(rec.value, did, target)
    try {
      await writeExtras(target, sidecar)
      // An empty sidecar is a delete of the extras, not a synced sidecar.
      if (hasExtras(sidecar)) result.extras++
    } catch {
      anyFailed = true
    }
  }

  // Reconcile before the presence heal and the rev stamp: a complete walk is
  // this repo's authoritative current state (see reconcileRepo).
  //
  // A walk that removed anything is reported incomplete so the rev is not
  // stamped over a reconcile no second read has corroborated. A correct removal
  // then costs one extra walk; a transiently wrong one heals on the next.
  //
  // `rev !== null` is the third gate: it means the walked host at least claims
  // to hold this repo. That it is the host the DID document *names* is
  // confirmPds's job, paid only once there is something to delete.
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
      // Already resolved from the DID document on this walk.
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
    // A host the DID document no longer names must not stay cached, or the next
    // walk probes the same abandoned endpoint and refuses again. Only an
    // answered resolution that named someone else invalidates it.
    if (removal.pds === 'moved') pdsAt = 0
  }

  // Past the deadline the heal's getRecord is overshoot; 'failed' puts it on
  // the unchanged-skip retry path rather than waiting a full resync.
  result.presence = deadlinePassed(deps.deadlineMs)
    ? 'failed'
    : await healVenuePresence(pds, did, fetchFn)

  result.complete = !anyFailed
  // The rev is only stamped after a complete walk; the PDS endpoint is cached
  // either way. A complete walk whose rev probe failed keeps the previous rev,
  // which it superset-covers. A failed presence heal does not block the stamp —
  // a permanently unreadable presence record would otherwise re-walk the whole
  // event history on every sweep.
  const next: RepoState = {
    pds,
    pdsAt,
    rev: result.complete ? (rev ?? state.rev) : state.rev,
    // A complete walk fed every record through the dual-write; a partial walk
    // keeps the old pair.
    gen: result.complete ? STORE_GENERATION : state.gen,
  }
  if (result.presence === 'failed') next.presenceFailed = true
  await writeState(did, next).catch(() => undefined)
  return result
}

// Only 'moved' may invalidate a cached endpoint; 'unknown' means the identity
// lookup could not say.
type PdsVerdict = 'confirmed' | 'moved' | 'unknown'

// Which of a repo's indexed URIs a complete walk has stopped vouching for.
// Scoped to the collections the walk is willing to judge, since "absent from
// the walk" carries no information about the rest.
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
// The walk used to be additive, so the only way an event left the store was a
// firehose delete op or the horizon trim. That misses a record deleted at the
// PDS during an outage longer than jetstream's retention, an update that
// re-dates an event out of the horizon, and an update that makes a record
// unparseable — and the trim can only reach those once the event's own date
// ages out, months away for a cancelled future show.
//
// Removals go through the same deleteEvent the firehose path uses. Two accepted
// costs: it also drops the event's members from the redis-only activity log,
// which re-walking cannot restore, and it is per-URI where the trim batches.
// The deadline check in the loop is what keeps the latter affordable.
async function reconcileRepo(args: {
  did: string
  storedUris: string[]
  indexedUris: ReadonlySet<string>
  collections: ReadonlySet<string>
  removeEvent: typeof deleteEvent
  max: number
  budget?: ReconcileBudget
  deadlineMs?: number
  // Deliberately a thunk: it costs a PLC round trip, and only a walk that
  // actually has removals to make should pay it.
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
    // Loud, because the alternative reading — the repo really did drop that
    // many events — wants a human. Reported as a failure so the repo lands on
    // the retry horizon: a refusal that stamped the rev would seal the repo
    // behind the unchanged-skip, so raising the cap would do nothing.
    console.warn(
      `[backfill] reconcile refused for ${args.did}: ${stale.length} stale events exceeds cap ${args.max}`,
    )
    return { removed: 0, failed: true }
  }
  // The same refusal against the sweep's shared pool, all-or-nothing per repo.
  //
  // The pool is *reserved* here in one synchronous step, not spent per removal:
  // repos are walked by concurrent workers, so a check now and a decrement after
  // the first await would let every worker read the same remaining count and
  // collectively overspend it. What the removals don't use is handed back.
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
  // request — hence its position after the cheap set arithmetic.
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
    // The most expensive stage per item, so it checks the deadline too, or the
    // cron's trim and status report would pay for the overshoot. Stopping is
    // reported as a failure so the repo retries rather than being stamped.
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
  // Hand back what the reservation did not spend.
  refund(removed)
  if (removed) {
    console.log(`[backfill] reconciled ${args.did}: removed ${removed}`)
  }
  return { removed, failed }
}

// The heal reads arbitrary third-party repos: an oversized record must not be
// pumped into the shared presence hash. Legitimate records are well under 2 KB.
const PRESENCE_MIRROR_MAX_BYTES = 8 * 1024

// Presence heal (VEN-843): jetstream only mirrors events.atoll.venue.profile
// while connected, so a claim published while the app was down never reaches
// redis until the venue re-saves. Upsert-only — absence and failures write
// nothing, so deletes stay the firehose's job and a stale PLC document can
// never erase a live claim. The outcome stays out of `complete`.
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
    // A missing record arrives as 400 RecordNotFound from reference PDSes and
    // as 404 through some proxies.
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
// Results keep input order (minus dedup) via index assignment.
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
  // Claimed indices are a dense prefix, so the attempted repos are exactly
  // results[0..next): a deadline stop just shortens the report.
  return results.slice(0, next)
}

// Optional env seeds. Discovery via the relay makes these unnecessary for
// coverage; they remain a way to prioritize repos the deployment cares about.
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
// last sync is older than resyncMs, stalest first, capped at batchSize.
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
  // Scheduling clock, intentionally not the ingest horizon's (see
  // BackfillDeps.cutoffMs).
  nowMs?: number
  resyncMs?: number
  batchSize?: number
  failureRetryMs?: number
  getRepoSweepCandidatesFn?: typeof getRepoSweepCandidates
  getRepoStatesFn?: typeof getRepoStates
  markRepoSyncedFn?: typeof markRepoSynced
}

// Backfill the due slice of seeds plus every known repo.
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
  // this order, so seeds win batch slots on a cold store.
  const due = selectReposToSync(
    [...new Set([...seeds, ...candidates.map((c) => c.did)])],
    syncTimes,
    nowMs,
    resyncMs,
    batchSize,
  )

  // One HMGET for the batch, after selection — the repo-state hash grows with
  // network-wide discovery, so reading all of it would make the sweep's fixed
  // cost scale with the whole network. A failed read degrades to no cache.
  const noStates: Record<string, RepoState> = {}
  const repoStates = await readStates(
    due.filter((repo) => repo.startsWith('did:')),
  ).catch(() => noStates)

  // A failed repo is stamped on a shorter retry horizon instead of not at all:
  // an unstamped repo sorts stalest forever, so the permanently unresolvable
  // DIDs any network-wide sweep turns up would occupy every batch head.
  // Backdating the stamp encodes the horizon.
  const failureStampMs = nowMs - Math.max(0, resyncMs - failureRetryMs)

  // Stamp inside the worker, keyed by both the input id and the resolved DID:
  // progress survives a mid-batch timeout.
  const results = await backfillRepos(due, {
    ...deps,
    // One pool for the whole sweep, so a truncating host shared by many repos
    // cannot spend each repo's cap in turn.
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

  // The sweep's own line in the log: runBackfill discards these results and the
  // cron's status JSON has no field for them.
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
// them up via discovery. Idempotent, so no process-level guard — one pinned to
// the lambda's lifetime would silently drop seeds after a store flush.
export async function registerSeedDids(): Promise<void> {
  await addKnownRepos(seedDids().filter((did) => did.startsWith('did:')))
}

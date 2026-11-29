import {
  appviewUrl,
  knob,
  parseCsvList,
  // Aliased: functions below take a parameter of that name.
  plcDirectoryUrl as configuredPlcDirectoryUrl,
  venueSeedDidsRaw,
} from '../config.ts'
import { isObject } from '../utils.ts'
import {
  EXTRAS_COLLECTION,
  eventCollections,
  extrasTarget,
  hasExtras,
  ingestCutoffMs,
  parseAtUri,
  toEvent,
  toExtras,
  withinIngestHorizon,
} from './parse.ts'
import { STORE_GENERATION } from '../db/schema.ts'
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
} from './store.ts'
import type { RepoState } from './store.ts'
import type { VenueEvent } from './types.ts'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '../venues/types.ts'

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
  // Ingest horizon floor; deliberately not SweepDeps.nowMs, so scheduling can
  // never shift which events are accepted.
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
  // Bounds how long a PDS migration can go unnoticed.
  pdsTtlMs?: number
  // Called as each repo finishes, so progress survives a mid-batch timeout.
  onResult?: (result: RepoBackfillResult) => Promise<void> | void
  // Workers stop claiming repos after this; in-flight repos finish and stamp.
  deadlineMs?: number
}

export type RepoBackfillResult = {
  repo: string
  did: string | null
  events: number
  extras: number
  // Parsed fine but fell outside the ingest horizon.
  skipped: number
  removed: number
  // No walk hit a fetch failure; the presence heal doesn't count.
  complete: boolean
  // Walk skipped: latest commit rev matches the last complete walk's.
  unchanged?: boolean
  // Unset when the repo never resolved.
  presence?: 'synced' | 'absent' | 'failed'
  error?: string
}

const DEFAULT_PLC = configuredPlcDirectoryUrl()
export const DEFAULT_APPVIEW = appviewUrl()
const PAGE_LIMIT = 100
const DEFAULT_MAX_PAGES = 50
const DEFAULT_PDS_TTL_MS = knob('backfillPdsTtlMs')
const FETCH_TIMEOUT_MS = knob('backfillFetchTimeoutMs')
// Per-repo cap on reconcile removals, against a PDS answering a truncated list as
// complete. Exactly 0 disables the reconcile (a negative falls back to the default).
const DEFAULT_RECONCILE_MAX = knob('backfillReconcileMax')

// Per-sweep cap: repos on a shared truncating host each stay under the per-repo cap.
const DEFAULT_RECONCILE_SWEEP_MAX = knob('backfillReconcileSweepMax')

export type ReconcileBudget = { remaining: number }

// Third-party PDSes: a hung socket would hold a worker slot until the platform kills it.
export const timedFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })

// `failed` marks a partial read (an error, or the page cap hit with a cursor
// pending), so it is never stamped as complete.
export type WalkLimits = {
  maxPages?: number
  deadlineMs?: number
  // Only the repo walk wants this: its completeness licenses the reconcile to delete.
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
    // The page cap doesn't bound wall-clock time.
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
    // No well-behaved host returns a cursor with no rows; a truncating proxy does.
    if (pageRows.length === 0) {
      if (limits.emptyPageIsPartial !== true) return { rows, failed: false }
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

// `repoMissing`: this host lacks the repo (re-resolve the PDS), as opposed to a
// transient failure (keep the cached endpoint).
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
      // RepoNotFound may be a migration, so re-resolve; a deactivated or taken-down
      // account is unavailable wherever it lives.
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

  // The resolve/probe fetches run before any per-page deadline check.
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

  // Only a fresh cached PDS is trusted: a migrated repo's old host can keep
  // answering with a frozen rev.
  let pds: string | null = null
  let pdsAt = state.pdsAt ?? 0
  let rev: string | null = null
  let probedPds: string | null = null
  let probeSaidGone = false
  // Not `pdsAt === nowMs`: a cached stamp can land on the same millisecond.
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
      if (pds !== probedPds) {
        const probe = await latestCommitRev(pds, did, fetchFn)
        if (probe.repoGone) {
          result.error = 'repo-unavailable'
          return result
        }
        rev = probe.rev
      }
    } else if (state.pds && !probeSaidGone) {
      // Keep a known-good endpoint through a PLC outage; pdsAt stays so resolution retries.
      pds = state.pds
    } else {
      result.error = 'unresolved-pds'
      return result
    }
  }

  // The rev is probed before the walk, so commits racing a walk surface on the next sweep.
  if (rev !== null && state.rev === rev && state.gen === STORE_GENERATION) {
    result.complete = true
    result.unchanged = true
    // Retry a presence heal that failed on the walk that stamped this rev.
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

  // Read before the walk, so an event a concurrent writer adds mid-walk is out of
  // the reconcile's reach. `null` (failed read, or reconcile off) stands it down.
  const storedBefore =
    reconcileMax > 0
      ? await readUris([did])
          .then((byDid) => byDid.get(did) ?? [])
          .catch(() => null)
      : null

  let anyFailed = false
  // Extras are keyed by (did, rkey).
  const ingested = new Set<string>()
  // Not derived from `ingested`: an rkey can be indexed under several collections.
  const indexedUris = new Set<string>()
  // Only collections that named a record are judged: an empty answer may be a host
  // that can't serve the collection.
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
    // The write is chunked and non-atomic, so a failure may still have committed most of it.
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
    // Not strict: the reconcile never judges the sidecar collection.
    { maxPages, deadlineMs: deps.deadlineMs },
  )
  if (extrasFailed) anyFailed = true
  for (const rec of extras) {
    const target = extrasTarget(did, rkeyFromUri(rec.uri), rec.value)
    if (!target) continue
    // A sidecar for a horizon-skipped event would never be reclaimed. Cross-repo
    // targets can't be checked here and pass through.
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

  // Any removal reports the walk incomplete, so the rev waits for a second walk to
  // corroborate it. `rev !== null`: the walked host claims to hold the repo.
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
    // Drop a cached host the DID document no longer names, or the next walk probes it again.
    if (removal.pds === 'moved') pdsAt = 0
  }

  // 'failed' puts the heal on the unchanged-skip retry path.
  result.presence = deadlinePassed(deps.deadlineMs)
    ? 'failed'
    : await healVenuePresence(pds, did, fetchFn)

  result.complete = !anyFailed
  // A failed presence heal doesn't block the stamp, or an unreadable record would
  // re-walk the whole history every sweep.
  const next: RepoState = {
    pds,
    pdsAt,
    rev: result.complete ? (rev ?? state.rev) : state.rev,
    gen: result.complete ? STORE_GENERATION : state.gen,
  }
  if (result.presence === 'failed') next.presenceFailed = true
  await writeState(did, next).catch(() => undefined)
  return result
}

type PdsVerdict = 'confirmed' | 'moved' | 'unknown'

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

// Removal also drops the event's activity-log members, which no re-walk restores.
async function reconcileRepo(args: {
  did: string
  storedUris: string[]
  indexedUris: ReadonlySet<string>
  collections: ReadonlySet<string>
  removeEvent: typeof deleteEvent
  max: number
  budget?: ReconcileBudget
  deadlineMs?: number
  // A thunk: it costs a PLC round trip, paid only when there is something to remove.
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
    // A failure, so the repo retries: stamping the rev would seal it behind the
    // unchanged-skip and raising the cap would do nothing.
    console.warn(
      `[backfill] reconcile refused for ${args.did}: ${stale.length} stale events exceeds cap ${args.max}`,
    )
    return { removed: 0, failed: true }
  }
  // Reserved synchronously: concurrent workers checking and decrementing across an
  // await would all read the same remaining count.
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
    // Stopping counts as a failure so the repo retries rather than being stamped.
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
  refund(removed)
  if (removed) {
    console.log(`[backfill] reconciled ${args.did}: removed ${removed}`)
  }
  return { removed, failed }
}

// Bounds what a third-party record can write into the shared presence hash.
const PRESENCE_MIRROR_MAX_BYTES = 8 * 1024

// Upsert-only: absence and failures write nothing, so a stale PLC document can
// never erase a live claim.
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
    // RecordNotFound is 400 from reference PDSes, 404 through some proxies.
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
  // Claimed indices are a dense prefix, so a deadline stop just shortens the report.
  return results.slice(0, next)
}

export function seedDids(): string[] {
  return parseCsvList(venueSeedDidsRaw())
}

const DEFAULT_RESYNC_MS = knob('backfillResyncMs')
const DEFAULT_BATCH_SIZE = knob('backfillBatchSize')
const DEFAULT_FAILURE_RETRY_MS = knob('backfillRetryMs')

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
  nowMs?: number
  resyncMs?: number
  batchSize?: number
  failureRetryMs?: number
  getRepoSweepCandidatesFn?: typeof getRepoSweepCandidates
  getRepoStatesFn?: typeof getRepoStates
  markRepoSyncedFn?: typeof markRepoSynced
}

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
  // Seeds first: the stable sort lets them win batch slots on a cold store.
  const due = selectReposToSync(
    [...new Set([...seeds, ...candidates.map((c) => c.did)])],
    syncTimes,
    nowMs,
    resyncMs,
    batchSize,
  )

  // Read after selection: the repo-state hash grows with the whole network.
  const noStates: Record<string, RepoState> = {}
  const repoStates = await readStates(
    due.filter((repo) => repo.startsWith('did:')),
  ).catch(() => noStates)

  // Failures are backdated onto a shorter retry horizon: left unstamped, an
  // unresolvable DID would lead every batch.
  const failureStampMs = nowMs - Math.max(0, resyncMs - failureRetryMs)

  const results = await backfillRepos(due, {
    ...deps,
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

  const removed = results.reduce((n, r) => n + r.removed, 0)
  if (removed) {
    const repos = results.filter((r) => r.removed > 0).length
    console.log(
      `[backfill] sweep removed ${removed} stale events across ${repos} repos`,
    )
  }
  return results
}

// No process-level once-guard: it would drop seeds after a store flush.
export async function registerSeedDids(): Promise<void> {
  await addKnownRepos(seedDids().filter((did) => did.startsWith('did:')))
}

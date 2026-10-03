import '@tanstack/react-start/server-only'
import { isObject } from '#/lib/utils'
import {
  EXTRAS_COLLECTION,
  envNumber,
  eventCollections,
  extrasTargetUri,
  ingestCutoffMs,
  parseCsvList,
  toArtists,
  toEvent,
  withinIngestHorizon,
} from './parse'
import {
  addKnownRepo,
  getKnownRepos,
  getRepoSyncTimes,
  markRepoSynced,
  setVenuePresence,
  upsertEvent,
  upsertExtras,
} from './store'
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
  upsertEventFn?: typeof upsertEvent
  upsertExtrasFn?: typeof upsertExtras
  // Invoked as each repo finishes, so progress (e.g. sync stamps) is recorded
  // even if the batch is killed partway through by a serverless time limit.
  onResult?: (result: RepoBackfillResult) => Promise<void> | void
}

export type RepoBackfillResult = {
  repo: string
  did: string | null
  events: number
  extras: number
  // Records parsed fine but fell outside the ingest horizon. Lets a sweep
  // distinguish "repo is empty" from "repo is all history" in cron output.
  skipped: number
  // True only when every event and extras walk finished without a fetch
  // failure. A partial read still upserts what it got, but must not be
  // stamped as a full sync or the missed tail would wait a whole resync
  // window. The presence heal is deliberately excluded (see backfillRepo).
  complete: boolean
  // Outcome of the venue-presence heal (policy: see backfillRepo); unset
  // when the repo never resolved.
  presence?: 'synced' | 'absent' | 'failed'
  error?: string
}

const DEFAULT_PLC = process.env.PLC_DIRECTORY_URL ?? 'https://plc.directory'
// Exported so every appview caller (backfill identity resolution, venue
// profile lookups) reroutes together under ATPROTO_APPVIEW_URL.
export const DEFAULT_APPVIEW =
  process.env.ATPROTO_APPVIEW_URL ?? 'https://public.api.bsky.app'
const PAGE_LIMIT = 100
const DEFAULT_MAX_PAGES = 50
const FETCH_TIMEOUT_MS = envNumber(
  process.env.BACKFILL_FETCH_TIMEOUT_MS,
  10_000,
)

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
export async function paginateXrpc(
  buildUrl: (cursor: string | undefined) => string,
  rowsKey: string,
  fetchFn: FetchLike,
  maxPages: number,
): Promise<{ rows: unknown[]; failed: boolean }> {
  const rows: unknown[] = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page++) {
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
    if (!cursor || pageRows.length === 0) return { rows, failed: false }
  }
  return { rows, failed: cursor !== undefined }
}

export function rkeyFromUri(uri: string): string {
  return uri.split('/').pop() ?? ''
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
// be incomplete and the repo should not be stamped as fully synced.
export async function listAllRecords(
  pds: string,
  did: string,
  collection: string,
  fetchFn: FetchLike,
  maxPages: number = DEFAULT_MAX_PAGES,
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
    maxPages,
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

// Backfill a single repo (handle or DID): its calendar events and, if present,
// its com.venuecms.event.extras artist sidecars.
export async function backfillRepo(
  handleOrDid: string,
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult> {
  const fetchFn = deps.fetchFn ?? timedFetch
  const plcUrl = deps.plcDirectoryUrl ?? DEFAULT_PLC
  const appViewUrl = deps.appViewUrl ?? DEFAULT_APPVIEW
  const collections = deps.eventCollections ?? eventCollections()
  const maxPages = deps.maxPages ?? DEFAULT_MAX_PAGES
  const writeEvent = deps.upsertEventFn ?? upsertEvent
  const writeExtras = deps.upsertExtrasFn ?? upsertExtras
  const cutoffMs = deps.cutoffMs ?? ingestCutoffMs(Date.now())

  const result: RepoBackfillResult = {
    repo: handleOrDid,
    did: null,
    events: 0,
    extras: 0,
    skipped: 0,
    complete: false,
  }

  const did = await resolveDid(handleOrDid, fetchFn, appViewUrl)
  if (!did) {
    result.error = 'unresolved-did'
    return result
  }
  result.did = did

  const pds = await resolvePds(did, fetchFn, plcUrl)
  if (!pds) {
    result.error = 'unresolved-pds'
    return result
  }

  let anyFailed = false
  const ingested = new Set<string>()
  for (const collection of collections) {
    const { records, failed } = await listAllRecords(
      pds,
      did,
      collection,
      fetchFn,
      maxPages,
    )
    // A failed read may be partial: keep what we got, but leave the repo
    // marked incomplete so the sweep stamps it on the retry horizon.
    if (failed) anyFailed = true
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
      try {
        await writeEvent(event)
        result.events++
        ingested.add(event.uri)
      } catch {
        /* skip a single bad write */
      }
    }
  }

  const { records: extras, failed: extrasFailed } = await listAllRecords(
    pds,
    did,
    EXTRAS_COLLECTION,
    fetchFn,
    maxPages,
  )
  if (extrasFailed) anyFailed = true
  for (const rec of extras) {
    const target = extrasTargetUri(did, rkeyFromUri(rec.uri), rec.value)
    // A sidecar for an event the horizon just skipped must not be written:
    // extras keys are only ever reclaimed alongside an indexed event, so each
    // one would be a permanent orphan re-created on every sweep. Cross-repo
    // strong refs can't be checked against this repo's walk and pass through.
    if (target.startsWith(`at://${did}/`) && !ingested.has(target)) continue
    const artists = toArtists(rec.value.artists)
    try {
      await writeExtras(target, artists)
      result.extras++
    } catch {
      /* skip a single bad write */
    }
  }

  result.presence = await healVenuePresence(pds, did, fetchFn)

  result.complete = !anyFailed
  return result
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
  return results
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
  getRepoSyncTimesFn?: typeof getRepoSyncTimes
  markRepoSyncedFn?: typeof markRepoSynced
}

// Backfill the due slice of seeds plus every known repo (firehose- or
// relay-discovered). Repos synced recently are skipped; successful syncs are
// stamped so the next sweep moves on to the remaining backlog.
export async function backfillDueRepos(
  deps: SweepDeps = {},
): Promise<RepoBackfillResult[]> {
  const readSyncTimes = deps.getRepoSyncTimesFn ?? getRepoSyncTimes
  const writeSyncTime = deps.markRepoSyncedFn ?? markRepoSynced
  const nowMs = deps.nowMs ?? Date.now()
  const resyncMs = deps.resyncMs ?? DEFAULT_RESYNC_MS
  const failureRetryMs = deps.failureRetryMs ?? DEFAULT_FAILURE_RETRY_MS

  const seeds = seedDids()
  const [known, syncTimes] = await Promise.all([
    getKnownRepos().catch(() => []),
    readSyncTimes().catch(() => ({})),
  ])
  // Seeds lead the union: among never-synced repos the stable sort preserves
  // this order, so seeds win batch slots on a cold store. Both sources are
  // already trimmed and non-empty; the Set only removes seed/known overlap.
  const due = selectReposToSync(
    [...new Set([...seeds, ...known])],
    syncTimes,
    nowMs,
    resyncMs,
    deps.batchSize,
  )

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
  return backfillRepos(due, {
    ...deps,
    onResult: async (result) => {
      const stampMs = !result.error && result.complete ? nowMs : failureStampMs
      const stamps = [writeSyncTime(result.repo, stampMs)]
      if (result.did && result.did !== result.repo) {
        stamps.push(writeSyncTime(result.did, stampMs))
      }
      await Promise.all(stamps)
    },
  })
}

// Register the seed DIDs into the store's known-repo set so later runs pick
// them up via discovery too. Idempotent.
export async function registerSeedDids(): Promise<void> {
  for (const did of seedDids()) {
    if (did.startsWith('did:')) await addKnownRepo(did).catch(() => undefined)
  }
}

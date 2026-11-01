import '@tanstack/react-start/server-only'
import { isObject } from '#/lib/utils'
import {
  EXTRAS_COLLECTION,
  envNumber,
  eventCollections,
  extrasTarget,
  ingestCutoffMs,
  parseCsvList,
  toArtists,
  toEvent,
  withinIngestHorizon,
} from './parse'
import { STORE_GENERATION } from '#/lib/db/migrations'
import {
  addKnownRepos,
  getKnownRepos,
  getRepoState,
  getRepoStates,
  getRepoSyncTimes,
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
// profile lookups) reroutes together under ATPROTO_APPVIEW_URL.
export const DEFAULT_APPVIEW =
  process.env.ATPROTO_APPVIEW_URL ?? 'https://public.api.bsky.app'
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
export type WalkLimits = { maxPages?: number; deadlineMs?: number }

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
    if (!cursor || pageRows.length === 0) return { rows, failed: false }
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
// be incomplete and the repo should not be stamped as fully synced.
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
  if (
    rev !== null &&
    state.rev === rev &&
    state.gen === STORE_GENERATION
  ) {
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

  let anyFailed = false
  // Rkeys this walk ingested (any collection) — what the sidecar pass checks
  // a same-repo extras target against, since extras are keyed by (did, rkey).
  const ingested = new Set<string>()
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
      { maxPages, deadlineMs: deps.deadlineMs },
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
    for (const event of batch) ingested.add(event.rkey)
  }

  const { records: extras, failed: extrasFailed } = await listAllRecords(
    pds,
    did,
    EXTRAS_COLLECTION,
    fetchFn,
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
    const artists = toArtists(rec.value.artists)
    try {
      await writeExtras(target, artists)
      // An empty-artist sidecar is a delete of the extras, not a synced
      // sidecar — it must not inflate the extras count in cron output.
      if (artists.length) result.extras++
    } catch {
      // Same reasoning as a failed event write: with the rev-skip in place, a
      // swallowed sidecar failure would be stamped as a complete walk and the
      // lost artists would never be retried until the repo publishes again.
      anyFailed = true
    }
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
  getRepoSyncTimesFn?: typeof getRepoSyncTimes
  getRepoStatesFn?: typeof getRepoStates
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

  const readStates = deps.getRepoStatesFn ?? getRepoStates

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
  return backfillRepos(due, {
    ...deps,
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
}

// Register the seed DIDs into the store's known-repo set so later runs pick
// them up via discovery too. One batched SADD per trigger; the write is
// idempotent in redis, so no process-level guard — a guard pinned to the
// lambda's lifetime would keep this a no-op after a store flush/eviction and
// silently drop the seeds from the known-repo set until a restart.
export async function registerSeedDids(): Promise<void> {
  await addKnownRepos(seedDids().filter((did) => did.startsWith('did:')))
}

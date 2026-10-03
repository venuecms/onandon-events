import {
  EXTRAS_COLLECTION,
  eventCollections,
  extrasTargetUri,
  parseCsvList,
  toArtists,
  toEvent,
} from './parse'
import { addKnownRepo, getKnownRepos, upsertEvent, upsertExtras } from './store'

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
  // Injectable store writers keep unit tests independent of the store module.
  upsertEventFn?: typeof upsertEvent
  upsertExtrasFn?: typeof upsertExtras
}

export type RepoBackfillResult = {
  repo: string
  did: string | null
  events: number
  extras: number
  error?: string
}

const DEFAULT_PLC = process.env.PLC_DIRECTORY_URL ?? 'https://plc.directory'
const DEFAULT_APPVIEW =
  process.env.ATPROTO_APPVIEW_URL ?? 'https://public.api.bsky.app'
const PAGE_LIMIT = 100
const DEFAULT_MAX_PAGES = 50

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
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
    const decoded = host
      .split(':')
      .map((seg) => decodeURIComponent(seg))
      .join('/')
    return `https://${decoded}/.well-known/did.json`
  }
  return null
}

// Fetch every record in a collection, following listRecords pagination.
export async function listAllRecords(
  pds: string,
  did: string,
  collection: string,
  fetchFn: FetchLike,
  maxPages: number = DEFAULT_MAX_PAGES,
): Promise<
  Array<{ uri: string; cid?: string; value: Record<string, unknown> }>
> {
  const out: Array<{
    uri: string
    cid?: string
    value: Record<string, unknown>
  }> = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      repo: did,
      collection,
      limit: String(PAGE_LIMIT),
    })
    if (cursor) params.set('cursor', cursor)
    let res
    try {
      res = await fetchFn(
        `${pds}/xrpc/com.atproto.repo.listRecords?${params.toString()}`,
      )
    } catch {
      break
    }
    if (!res.ok) break
    const body = await res.json().catch(() => null)
    if (!isObject(body)) break
    const records = Array.isArray(body.records) ? body.records : []
    for (const rec of records) {
      if (!isObject(rec) || typeof rec.uri !== 'string') continue
      const value = isObject(rec.value) ? rec.value : {}
      out.push({
        uri: rec.uri,
        cid: typeof rec.cid === 'string' ? rec.cid : undefined,
        value,
      })
    }
    cursor = typeof body.cursor === 'string' ? body.cursor : undefined
    if (!cursor || records.length === 0) break
  }
  return out
}

// Backfill a single repo (handle or DID): its calendar events and, if present,
// its com.venuecms.event.extras artist sidecars.
export async function backfillRepo(
  handleOrDid: string,
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult> {
  const fetchFn = deps.fetchFn ?? globalThis.fetch
  const plcUrl = deps.plcDirectoryUrl ?? DEFAULT_PLC
  const appViewUrl = deps.appViewUrl ?? DEFAULT_APPVIEW
  const collections = deps.eventCollections ?? eventCollections()
  const maxPages = deps.maxPages ?? DEFAULT_MAX_PAGES
  const writeEvent = deps.upsertEventFn ?? upsertEvent
  const writeExtras = deps.upsertExtrasFn ?? upsertExtras

  const result: RepoBackfillResult = {
    repo: handleOrDid,
    did: null,
    events: 0,
    extras: 0,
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

  for (const collection of collections) {
    const records = await listAllRecords(
      pds,
      did,
      collection,
      fetchFn,
      maxPages,
    )
    for (const rec of records) {
      const event = toEvent(
        collection,
        did,
        rkeyFromUri(rec.uri),
        rec.cid,
        rec.value,
      )
      if (!event) continue
      try {
        await writeEvent(event)
        result.events++
      } catch {
        /* skip a single bad write */
      }
    }
  }

  const extras = await listAllRecords(
    pds,
    did,
    EXTRAS_COLLECTION,
    fetchFn,
    maxPages,
  )
  for (const rec of extras) {
    const target = extrasTargetUri(did, rkeyFromUri(rec.uri), rec.value)
    const artists = toArtists(rec.value.artists)
    try {
      await writeExtras(target, artists)
      result.extras++
    } catch {
      /* skip a single bad write */
    }
  }

  return result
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
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }
  }

  const workers = Math.min(BACKFILL_CONCURRENCY, queue.length)
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

// The set of repos to backfill: env seeds plus any DID discovered live on the
// firehose (persisted in the store). Seeds ensure known publishers surface even
// if they haven't emitted a commit recently enough for discovery.
export function seedDids(): string[] {
  return parseCsvList(process.env.VENUE_SEED_DIDS)
}

// Backfill only the env-seeded repos. Bounded and small, so it is safe to await
// on a cold page load without risking a serverless timeout.
export async function backfillSeeds(
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult[]> {
  return backfillRepos(seedDids(), deps)
}

// Backfill seeds plus every repo discovered on the firehose. Unbounded in the
// repo count, so this belongs on the cron / background path, not inline.
export async function backfillAllRepos(
  deps: BackfillDeps = {},
): Promise<RepoBackfillResult[]> {
  const seeds = seedDids()
  const known = await getKnownRepos().catch(() => [])
  return backfillRepos([...seeds, ...known], deps)
}

// Register the seed DIDs into the store's known-repo set so later runs pick
// them up via discovery too. Idempotent.
export async function registerSeedDids(): Promise<void> {
  for (const did of seedDids()) {
    if (did.startsWith('did:')) await addKnownRepo(did).catch(() => undefined)
  }
}

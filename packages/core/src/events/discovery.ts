// `relayUrl` is aliased: the walkers below take one as a parameter of that
// name, and the shadowing reads as a bug.
import { knob, relayUrl as configuredRelayUrl } from '../config.ts'
import { isObject } from '../utils.ts'
import { paginateXrpc, timedFetch } from './backfill.ts'
import type { FetchLike, WalkLimits } from './backfill.ts'
import { eventCollections } from './parse.ts'
import { addKnownRepos, getMeta, setMeta } from './store.ts'
import { VENUE_PROFILE_COLLECTION } from '../venues/types.ts'

// Network-wide repo discovery. The relay indexes which repos hold records of a
// given collection (com.atproto.sync.listReposByCollection), so we can find
// every calendar-event publisher on the network without any predefined DIDs.
// Discovered DIDs land in the store's known-repo set; the listRecords backfill
// then pulls each repo's full history.

const DEFAULT_RELAY = configuredRelayUrl()
const PAGE_LIMIT = 2000
// 25 pages × 2000 = 50k repos per collection — far above today's network-wide
// publisher count, while still bounding a malformed/hostile cursor loop.
const DEFAULT_MAX_PAGES = 25

export type DiscoveryDeps = {
  fetchFn?: FetchLike
  relayUrl?: string
  collections?: string[]
  maxPages?: number
  // Wall-clock bound shared with the cron pipeline (see runBackfill):
  // discovery runs inside a cron tick, so an unbounded relay walk here could
  // burn the function budget before the repo sweep ever consulted its own
  // deadline.
  deadlineMs?: number
  addKnownReposFn?: typeof addKnownRepos
}

// Enumerate every DID the relay knows to hold records in `collection`,
// following cursor pagination. `failed` marks a walk that ended on a fetch
// failure, so callers can treat the result as possibly incomplete.
export async function listReposByCollection(
  collection: string,
  fetchFn: FetchLike,
  relayUrl: string = DEFAULT_RELAY,
  limits: WalkLimits = {},
): Promise<{ dids: string[]; failed: boolean }> {
  const { rows, failed } = await paginateXrpc(
    (cursor) => {
      const params = new URLSearchParams({
        collection,
        limit: String(PAGE_LIMIT),
      })
      if (cursor) params.set('cursor', cursor)
      return `${relayUrl.replace(/\/$/, '')}/xrpc/com.atproto.sync.listReposByCollection?${params.toString()}`
    },
    'repos',
    fetchFn,
    {
      maxPages: limits.maxPages ?? DEFAULT_MAX_PAGES,
      deadlineMs: limits.deadlineMs,
    },
  )
  const dids: string[] = []
  for (const repo of rows) {
    if (isObject(repo) && typeof repo.did === 'string' && repo.did) {
      dids.push(repo.did)
    }
  }
  return { dids, failed }
}

// Sweep the relay for every repo holding any of our event collections and
// register the distinct DIDs as known repos in one batched write. Idempotent.
export async function discoverRepos(
  deps: DiscoveryDeps = {},
): Promise<{ discovered: number; failed: boolean }> {
  const fetchFn = deps.fetchFn ?? timedFetch
  const relayUrl = deps.relayUrl ?? DEFAULT_RELAY
  // The presence collection rides along on every sweep (VEN-843): a venue
  // that claimed its page while the app was down and has never published an
  // event appears in no event-collection walk, so without this leg the
  // backfill sweep would never visit it and its presence mirror could not
  // heal. The Set guards against the collection also appearing in
  // JETSTREAM_COLLECTIONS, which would double the relay walk.
  const collections = [
    ...new Set([
      ...(deps.collections ?? eventCollections()),
      VENUE_PROFILE_COLLECTION,
    ]),
  ]
  const maxPages = deps.maxPages ?? DEFAULT_MAX_PAGES
  const register = deps.addKnownReposFn ?? addKnownRepos

  // The per-collection walks are cursor-independent, so they run concurrently;
  // discovery sits on the cold first-paint path and sequential walks would sum
  // their latencies.
  const walks = await Promise.all(
    collections.map(async (collection) => ({
      collection,
      ...(await listReposByCollection(collection, fetchFn, relayUrl, {
        maxPages,
        deadlineMs: deps.deadlineMs,
      })),
    })),
  )
  const seen = new Set<string>()
  let anyFailed = false
  for (const { collection, dids, failed } of walks) {
    // The presence leg never gates the cadence stamp: relays have no duty to
    // index an app-private NSID, and one permanently failing walk would
    // otherwise collapse the discovery interval into every page view.
    if (failed && collection !== VENUE_PROFILE_COLLECTION) anyFailed = true
    for (const did of dids) seen.add(did)
  }
  if (seen.size > 0) {
    // A failed persist must surface as a failed sweep: the DIDs were found but
    // not stored, so stamping this run as successful would silently drop them
    // until the next relay change.
    try {
      await register([...seen])
    } catch {
      anyFailed = true
    }
  }
  return { discovered: seen.size, failed: anyFailed }
}

// Hourly because each run walks the relay and re-sends every DID it finds to
// the store, nearly all of them already known. Publishers that post between
// runs still arrive through the firehose (see addKnownRepo in jetstream.ts).
const DISCOVERY_INTERVAL_MS = knob('discoveryIntervalMs')
const DISCOVERY_STAMP_KEY = 'lastDiscoveredAt'

export type DiscoveryCadenceDeps = DiscoveryDeps & {
  nowMs?: number
  intervalMs?: number
  getMetaFn?: typeof getMeta
  setMetaFn?: typeof setMeta
}

// Relay discovery on its own persisted cadence, decoupled from the replay
// staleness window that triggers backfills on page views — otherwise every
// stale page view would sweep the relay. Only a sweep that both walked the
// relay and persisted its DIDs is stamped; a failed one retries on the next
// trigger.
export async function discoverReposIfDue(
  deps: DiscoveryCadenceDeps = {},
): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  // Through setMeta, so the stamp lands in the store readMeta consults —
  // split halves would repeat the full relay walk on every trigger, the
  // exact amplification this gate exists to prevent. That couples stamping
  // to the serving store being writable, which is the right coupling: the
  // sweep's output (addKnownRepos) propagates the same store's failures, so
  // a run that could not persist its DIDs retries next trigger either way.
  const writeMeta = deps.setMetaFn ?? setMeta
  const nowMs = deps.nowMs ?? Date.now()
  const intervalMs = deps.intervalMs ?? DISCOVERY_INTERVAL_MS

  const raw = await readMeta(DISCOVERY_STAMP_KEY).catch(() => null)
  const last = raw ? Number(raw) : 0
  if (Number.isFinite(last) && nowMs - last < intervalMs) return

  // discoverRepos is total: every fetch/parse failure folds into `failed`.
  const result = await discoverRepos(deps)
  if (!result.failed) {
    await writeMeta(DISCOVERY_STAMP_KEY, String(nowMs)).catch(() => undefined)
  }
}

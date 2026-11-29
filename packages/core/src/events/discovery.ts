// Aliased: the walkers take a `relayUrl` parameter.
import { knob, relayUrl as configuredRelayUrl } from '../config.ts'
import { isObject } from '../utils.ts'
import { paginateXrpc, timedFetch } from './backfill.ts'
import type { FetchLike, WalkLimits } from './backfill.ts'
import { eventCollections } from './parse.ts'
import { addKnownRepos, getMeta, setMeta } from './store.ts'
import { VENUE_PROFILE_COLLECTION } from '../venues/types.ts'

const DEFAULT_RELAY = configuredRelayUrl()
const PAGE_LIMIT = 2000
// Bounds a malformed or hostile cursor loop.
const DEFAULT_MAX_PAGES = 25

export type DiscoveryDeps = {
  fetchFn?: FetchLike
  relayUrl?: string
  collections?: string[]
  maxPages?: number
  // Discovery runs inside a cron tick, so an unbounded walk could burn the
  // function budget before the repo sweep checks its own deadline.
  deadlineMs?: number
  addKnownReposFn?: typeof addKnownRepos
}

// `failed` marks a walk that ended on a fetch failure, so the result may be incomplete.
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

export async function discoverRepos(
  deps: DiscoveryDeps = {},
): Promise<{ discovered: number; failed: boolean }> {
  const fetchFn = deps.fetchFn ?? timedFetch
  const relayUrl = deps.relayUrl ?? DEFAULT_RELAY
  // The presence collection rides along so a venue that claimed its page but
  // never published an event is still visited.
  const collections = [
    ...new Set([
      ...(deps.collections ?? eventCollections()),
      VENUE_PROFILE_COLLECTION,
    ]),
  ]
  const maxPages = deps.maxPages ?? DEFAULT_MAX_PAGES
  const register = deps.addKnownReposFn ?? addKnownRepos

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
    // Relays need not index an app-private NSID; letting this leg fail the sweep
    // would rerun discovery on every page view.
    if (failed && collection !== VENUE_PROFILE_COLLECTION) anyFailed = true
    for (const did of dids) seen.add(did)
  }
  if (seen.size > 0) {
    // A failed persist fails the sweep, or the found DIDs would be dropped.
    try {
      await register([...seen])
    } catch {
      anyFailed = true
    }
  }
  return { discovered: seen.size, failed: anyFailed }
}

const DISCOVERY_INTERVAL_MS = knob('discoveryIntervalMs')
const DISCOVERY_STAMP_KEY = 'lastDiscoveredAt'

export type DiscoveryCadenceDeps = DiscoveryDeps & {
  nowMs?: number
  intervalMs?: number
  getMetaFn?: typeof getMeta
  setMetaFn?: typeof setMeta
}

// Only a sweep that walked the relay and persisted its DIDs is stamped.
export async function discoverReposIfDue(
  deps: DiscoveryCadenceDeps = {},
): Promise<void> {
  const readMeta = deps.getMetaFn ?? getMeta
  // Through setMeta, so the stamp lands in the store readMeta consults.
  const writeMeta = deps.setMetaFn ?? setMeta
  const nowMs = deps.nowMs ?? Date.now()
  const intervalMs = deps.intervalMs ?? DISCOVERY_INTERVAL_MS

  const raw = await readMeta(DISCOVERY_STAMP_KEY).catch(() => null)
  const last = raw ? Number(raw) : 0
  if (Number.isFinite(last) && nowMs - last < intervalMs) return

  const result = await discoverRepos(deps)
  if (!result.failed) {
    await writeMeta(DISCOVERY_STAMP_KEY, String(nowMs)).catch(() => undefined)
  }
}

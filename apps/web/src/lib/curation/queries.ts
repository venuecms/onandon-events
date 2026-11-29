import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { ACTIVITY_QUERY_PREFIX } from '#/lib/activity/queries'
import { sessionQuery } from '#/lib/auth/session-query'
import { MAP_EVENTS_QUERY_PREFIX } from '#/lib/map/queries'
import {
  DISCOVERY_QUERY_PREFIX,
  discoveryQuery,
} from '#/lib/onboarding/queries'
import {
  fetchForYou,
  fetchForYouEarlier,
  fetchForYouFiltered,
  fetchSaved,
} from './api'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import type { EventFilters } from '#/lib/events/types'
import type {
  EarlierFeedPayload,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from './types'

// Keyed by viewer: an entry outliving a logout would hand the next person
// the previous one's feed.
const FOR_YOU_QUERY_PREFIX = ['for-you'] as const

const FOR_YOU_STALE_TIME = 30_000

// Above the default five minutes, so a return to the landing page doesn't suspend.
const FOR_YOU_GC_TIME = 30 * 60_000

// A degraded or wrong-viewer payload would stick under a key the root loader never changes.
function feedWorthKeeping(
  feed: FeedPayload,
  viewerDid: string | null,
): boolean {
  if (feed.friendsDegraded) return false
  return payloadWorthKeeping(feed, viewerDid)
}

// The DID, not signed-in-ness: an account switched in another tab leaves the
// root match's session behind.
function payloadWorthKeeping(
  payload: { degraded: boolean; did?: string; signedIn: boolean },
  viewerDid: string | null,
): boolean {
  if (payload.degraded) return false
  if ((payload.did ?? null) !== viewerDid) return false
  return payload.signedIn === (viewerDid !== null)
}

function worthKeeping(
  data: ForYouPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined) return false
  if (data.activity.degraded) return false
  return feedWorthKeeping(data.feed, viewerDid)
}

export function forYouQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...FOR_YOU_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: ({ signal }) => fetchForYou({ signal }),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? FOR_YOU_STALE_TIME : 0,
    gcTime: FOR_YOU_GC_TIME,
    // A refocus is not a new visit, and re-reading this on every one would be
    // the most expensive habit in the app.
    refetchOnWindowFocus: false,
  })
}

// Long enough that one interaction's writes coalesce into one read.
export const FOR_YOU_REFETCH_DELAY_MS = 300

const pendingForYouRefetch = new WeakMap<
  QueryClient,
  ReturnType<typeof setTimeout>
>()

// Only the viewer's unfiltered, inactive entry, and only if worth keeping:
// otherwise every write during a store blip re-runs the whole read.
function refetchForYouFeed(
  queryClient: QueryClient,
  viewerDid: string | null,
): void {
  const prior = pendingForYouRefetch.get(queryClient)
  if (prior !== undefined) clearTimeout(prior)
  const timer = setTimeout(() => {
    pendingForYouRefetch.delete(queryClient)
    void queryClient.refetchQueries(
      {
        queryKey: forYouQuery(viewerDid).queryKey,
        exact: true,
        type: 'inactive',
        predicate: (query) =>
          query.state.status === 'success' &&
          worthKeeping(
            query.state.data as ForYouPayload | undefined,
            viewerDid,
          ),
      },
      // Any pre-write read was cancelled by the invalidation, so one in flight already knows the write.
      { cancelRefetch: false },
    )
  }, FOR_YOU_REFETCH_DELAY_MS)
  pendingForYouRefetch.set(queryClient, timer)
}

function earlierWorthKeeping(
  data: InfiniteData<EarlierFeedPayload> | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined) return false
  return data.pages.every((page) => payloadWorthKeeping(page, viewerDid))
}

// A stale infinite entry refetches every page, so a write trims it to its head first.
function trimEarlierWalk(
  queryClient: QueryClient,
  viewerDid: string | null,
): void {
  queryClient.setQueryData<InfiniteData<EarlierFeedPayload, string | null>>(
    forYouEarlierQuery(viewerDid).queryKey,
    // undefined bails out: a no-op setQueryData would wipe the invalidated mark.
    (prev) =>
      prev && prev.pages.length > 1
        ? {
            pages: prev.pages.slice(0, 1),
            pageParams: prev.pageParams.slice(0, 1),
          }
        : undefined,
  )
}

// Under forYouQuery's prefix so invalidateCuratedFeeds and patchFollowedVenues reach it.
export function forYouEarlierQuery(viewerDid: string | null) {
  return infiniteQueryOptions({
    queryKey: [...FOR_YOU_QUERY_PREFIX, viewerDid ?? '', 'earlier'] as const,
    queryFn: ({ pageParam, signal }) =>
      fetchForYouEarlier(pageParam ? { cursor: pageParam } : {}, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: (query) =>
      earlierWorthKeeping(query.state.data, viewerDid) ? FOR_YOU_STALE_TIME : 0,
    gcTime: FOR_YOU_GC_TIME,
    refetchOnWindowFocus: false,
  })
}

function forYouFilteredKey(viewerDid: string | null) {
  return [...FOR_YOU_QUERY_PREFIX, viewerDid ?? '', 'filtered'] as const
}

export function forYouFilteredQuery(
  viewerDid: string | null,
  filters: EventFilters,
) {
  return queryOptions({
    queryKey: [...forYouFilteredKey(viewerDid), filters] as const,
    queryFn: ({ signal }) => fetchForYouFiltered(filters, { signal }),
    staleTime: (query) =>
      query.state.data && feedWorthKeeping(query.state.data, viewerDid)
        ? FOR_YOU_STALE_TIME
        : 0,
    refetchOnWindowFocus: false,
  })
}

const SAVED_QUERY_PREFIX = ['saved'] as const

const SAVED_STALE_TIME = 30_000

function savedWorthKeeping(
  data: SavedPayload | undefined,
  viewerDid: string | null,
): boolean {
  return data !== undefined && payloadWorthKeeping(data, viewerDid)
}

export function savedQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...SAVED_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: ({ signal }) => fetchSaved({ signal }),
    staleTime: (query) =>
      savedWorthKeeping(query.state.data, viewerDid) ? SAVED_STALE_TIME : 0,
    refetchOnWindowFocus: false,
  })
}

// `refetchType: 'none'`, or each write re-reads every active entry at once.
// Cancel first (only entries with data: query-core rethrows a reverted cancel
// without it), or a pre-write read resolves afterwards and clears the invalidation.
export function invalidateCuratedFeeds(queryClient: QueryClient): void {
  // Includes the discovery entry, or a follow made outside the rail leaves the
  // rail offering that venue. No session, no warm-up.
  const viewer = queryClient.getQueryData(sessionQuery().queryKey)
  if (viewer) trimEarlierWalk(queryClient, viewer.did)
  for (const queryKey of [
    FOR_YOU_QUERY_PREFIX,
    ACTIVITY_QUERY_PREFIX,
    SAVED_QUERY_PREFIX,
    DISCOVERY_QUERY_PREFIX,
    MAP_EVENTS_QUERY_PREFIX,
  ]) {
    void queryClient.cancelQueries({
      queryKey,
      predicate: (query) => query.state.data !== undefined,
    })
    void queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
  }
  if (viewer) refetchForYouFeed(queryClient, viewer.did)
}

/** Patches every cached copy of the follow list; feeds composed from it are re-read. */
export function patchFollowedVenues(
  queryClient: QueryClient,
  viewerDid: string | null,
  dids: readonly string[],
  following: boolean,
): void {
  if (dids.length === 0) return
  const next = (existing: string[]): string[] => {
    const set = new Set(existing)
    for (const did of dids) {
      if (following) set.add(did)
      else set.delete(did)
    }
    return [...set]
  }
  queryClient.setQueryData(forYouQuery(viewerDid).queryKey, (prev) =>
    prev
      ? {
          ...prev,
          feed: { ...prev.feed, followedDids: next(prev.feed.followedDids) },
        }
      : prev,
  )
  queryClient.setQueriesData<FeedPayload>(
    { queryKey: forYouFilteredKey(viewerDid) },
    (prev) =>
      prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  queryClient.setQueryData(discoveryQuery(viewerDid).queryKey, (prev) =>
    prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  // An unmounted in-flight read is cancelled, since landing later it would clear the invalidation.
  trimEarlierWalk(queryClient, viewerDid)
  for (const queryKey of [FOR_YOU_QUERY_PREFIX, ACTIVITY_QUERY_PREFIX]) {
    void queryClient.cancelQueries({
      queryKey,
      type: 'inactive',
      predicate: (query) => query.state.data !== undefined,
    })
    void queryClient.invalidateQueries({ queryKey })
  }
  refetchForYouFeed(queryClient, viewerDid)
  void queryClient.invalidateQueries({
    queryKey: MAP_EVENTS_QUERY_PREFIX,
    refetchType: 'none',
  })
  // The suggestions entry is left alone: it is the same public ranking for every viewer.
}

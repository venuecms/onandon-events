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

// Through the shared query cache rather than straight out of the route loader:
// with `defaultPreload: 'intent'` every hover over the first header tab ran
// this read and threw the answer away, and the click paid for all of it again.
// Keyed by viewer: an entry that outlived a logout in the same tab would hand
// the next person the previous one's personal feed.
const FOR_YOU_QUERY_PREFIX = ['for-you'] as const

// Matches the store's own refresh cadence: it defers a re-read rather than
// preventing one, and the cached payload still paints immediately.
const FOR_YOU_STALE_TIME = 30_000

// How long the landing payload is kept once nothing is mounted on it. Under the
// default five minutes, a return to the app's front door pays its heaviest read
// behind a suspense fallback. The staleness rules are untouched.
const FOR_YOU_GC_TIME = 30 * 60_000

// A degraded feed means the page is telling the viewer it couldn't be loaded,
// and a payload that disagrees with the header about who is looking would stick
// under a signed-in key the root loader never changes. worthKeeping below asks
// the same of the activity column.
function feedWorthKeeping(
  feed: FeedPayload,
  viewerDid: string | null,
): boolean {
  // And a feed missing its friend leg, for the same reason: nothing retries it
  // inside the window. Named rather than folded into the activity check, in
  // case the two stop coming off one failed walk.
  if (feed.friendsDegraded) return false
  return payloadWorthKeeping(feed, viewerDid)
}

// The DID, not just signed-in-ness: an account switched in another tab leaves
// the root match's session behind, and cached under the stale key this is one
// account's feed — and calendar subscription URL — under the other's handle.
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

// Long enough that one interaction's writes coalesce into one read, and far
// shorter than any navigation back to the page it is warming. Writes seconds
// apart deliberately each re-arm it. Exported for the tests that wait it out.
export const FOR_YOU_REFETCH_DELAY_MS = 300

// One pending dispatch per cache, so a burst of writes costs the single read
// that knows them all rather than one read per write.
const pendingForYouRefetch = new WeakMap<
  QueryClient,
  ReturnType<typeof setTimeout>
>()

// For You is the first page of every visit, so "stale until the navigation
// reads through" meant the most prominent page repainted only after its
// heaviest read. Exactly the viewer's unfiltered entry, never the prefix:
// filtered entries are one per filter state tried, and the prefix can hold a
// previous account's. Only inactive entries, and only one worth keeping:
// fetchForYou resolves a degraded payload rather than rejecting, so during a
// store blip every confirmed write would re-run the whole read against the
// struggling backend.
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
      // Join a read already in flight: any pre-write read on this entry was
      // cancelled by the invalidation, so one in flight started after the write
      // and already knows what this warm-up would ask for.
      { cancelRefetch: false },
    )
  }, FOR_YOU_REFETCH_DELAY_MS)
  pendingForYouRefetch.set(queryClient, timer)
}

// Asked of every loaded page of the Earlier walk: the pages are one list, and
// react-query refetches a stale infinite entry as a whole.
function earlierWorthKeeping(
  data: InfiniteData<EarlierFeedPayload> | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined) return false
  return data.pages.every((page) => payloadWorthKeeping(page, viewerDid))
}

// A stale infinite entry refetches every page it holds, in sequence, each
// paying the Earlier walk's own PDS reads — so a write trims it to its head
// first.
function trimEarlierWalk(
  queryClient: QueryClient,
  viewerDid: string | null,
): void {
  queryClient.setQueryData<InfiniteData<EarlierFeedPayload, string | null>>(
    forYouEarlierQuery(viewerDid).queryKey,
    // undefined bails the update out entirely: setQueryData counts as a fresh
    // success, so a no-op trim would wipe the invalidated mark off the entry.
    (prev) =>
      prev && prev.pages.length > 1
        ? {
            pages: prev.pages.slice(0, 1),
            pageParams: prev.pageParams.slice(0, 1),
          }
        : undefined,
  )
}

// Its own entry under the same prefix as forYouQuery, so invalidateCuratedFeeds
// and patchFollowedVenues reach it. Keyed by viewer like everything else here.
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

// Its own entry beside forYouQuery's, which keeps answering the activity column
// and the rail, so a search box doesn't re-read them per keystroke.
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

// Its own entry rather than a selector over forYouQuery's: the two reads cost
// different amounts, so sharing one would make opening Saved pay for a page it
// isn't.
const SAVED_QUERY_PREFIX = ['saved'] as const

const SAVED_STALE_TIME = 30_000

// The same two refusals forYouQuery documents, and the DID rather than just
// signed-in-ness for the same reason.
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
    // A refocus is not a new visit, and this read walks the viewer's whole
    // bookmark collection on their PDS.
    refetchOnWindowFocus: false,
  })
}

// `refetchType: 'none'`, not the default: an active entry would re-read at
// once, so starring three items would run three whole fetchForYou reads while
// the viewer watches. Cancel first, or a read that started before this write
// resolves afterwards and clears the invalidation — but only for entries that
// already hold something, since query-core rethrows a reverted cancel with no
// previous data.
export function invalidateCuratedFeeds(queryClient: QueryClient): void {
  // The discovery entry is in here for follows specifically: without it,
  // following from a venue or event page leaves the rail offering that venue
  // for the rest of its window. A follow made *in* the rail goes through
  // patchFollowedVenues. The invalidation below stays prefix-wide on purpose —
  // a wrong guess there loses a write, where here it only misdirects a warm-up
  // read. No session entry means no warm-up: warming the signed-out key would
  // burn the heaviest read on an entry no signed-in landing paints from.
  //
  // The rail's *suggestions* are not in the list: that read ranks for nobody
  // and a follow cannot change what it answers. Which of its rows the viewer
  // already follows comes from the discovery entry above, and the rail
  // subtracts it at render time.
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

/**
 * The patch makes every cached copy of the list agree at once; the feeds composed
 * from it are re-read too, since only a read can bring the follow's events in.
 * Every entry, because the rail and /welcome read the same list through different
 * keys, and a list rather than one DID because /welcome follows a whole pack.
 */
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
  // Every filter state the viewer has visited: each holds its own copy of the list.
  queryClient.setQueriesData<FeedPayload>(
    { queryKey: forYouFilteredKey(viewerDid) },
    (prev) =>
      prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  queryClient.setQueryData(discoveryQuery(viewerDid).queryKey, (prev) =>
    prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  // invalidateQueries restarts a mounted read already in flight, so a run of
  // follows costs one answer that knows them all. An unmounted read is
  // cancelled instead, since landing later it would clear the invalidation.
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
  // Stale rather than patched: pins can't be derived from a follow list.
  void queryClient.invalidateQueries({
    queryKey: MAP_EVENTS_QUERY_PREFIX,
    refetchType: 'none',
  })
  // The suggestions entry is left alone, unlike every other read here. It is
  // the public ranking — the same rows for every viewer, filtered by the rail
  // itself out of the follow lists patched above — so a re-read would spend a
  // request to be handed the same rows back.
}

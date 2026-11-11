import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { ACTIVITY_QUERY_PREFIX } from '#/lib/activity/queries'
import { sessionQuery } from '#/lib/auth/session-query'
import { MAP_EVENTS_QUERY_PREFIX } from '#/lib/map/queries'
import {
  DISCOVERY_QUERY_PREFIX,
  FOLLOW_SUGGESTIONS_QUERY_PREFIX,
  discoveryQuery,
} from '#/lib/onboarding/queries'
import {
  fetchForYou,
  fetchForYouEarlier,
  fetchForYouFiltered,
  fetchSaved,
} from './functions'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import type { EventFilters } from '#/lib/events/types'
import type {
  EarlierFeedPayload,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from './functions'

// For You's whole payload — the personal feed and the activity column beside it,
// which fetchForYou answers in one round trip.
//
// Through the shared query cache rather than straight out of the route loader:
// "For You" is the landing page and the first header tab, so with
// `defaultPreload: 'intent'` every hover over it ran this read and threw the
// answer away, and the click that followed paid for all of it again (VEN-860).
//
// Keyed by viewer, like viewerEventStateQuery: an entry that outlived a logout in
// the same tab would hand the next person the previous one's personal feed.
const FOR_YOU_QUERY_PREFIX = ['for-you'] as const

// Matches the store's own refresh cadence, same as the event feed's: it defers a
// re-read rather than preventing one, and the cached payload still paints
// immediately while that re-read runs.
const FOR_YOU_STALE_TIME = 30_000

// How long the landing payload is kept once nothing is mounted on it (VEN-1069).
// Under the default five minutes, reading another tab for a while collects this
// entry and the return to the app's front door pays its heaviest read behind a
// suspense fallback. The staleness rules are untouched, so longer retention never
// extends how long a wrong answer is *trusted* — only how long a refused one still
// exists to repaint for the length of the read that corrects it, which is the
// route loader's documented trade taken here at the same price.
const FOR_YOU_GC_TIME = 30 * 60_000

// The same two exclusions activityQuery documents, applied to both columns:
// either one degrading means the page is telling the viewer it couldn't be loaded,
// and a payload that disagrees with the header about who is looking (session
// restore degraded to null) would stick under a signed-in key, because the root
// loader never changes that key.
function feedWorthKeeping(
  feed: FeedPayload,
  viewerDid: string | null,
): boolean {
  // And a feed missing its friend leg (VEN-1017), for the same reason: nothing
  // retries it inside the window. Named rather than left to the activity check
  // below — both flags come off one failed walk today, but a payload carrying the
  // admission must not become cacheable the day they stop sharing a source.
  if (feed.friendsDegraded) return false
  return payloadWorthKeeping(feed, viewerDid)
}

// The refusals every viewer-keyed payload here shares. The DID, not just
// signed-in-ness, because these payloads carry one: an account switched in
// another tab leaves the root match's session behind (staleTime Infinity), and
// the next read here answers for whoever the cookie is now — which cached under
// the stale key is one account's feed under the other's handle, and its
// calendar subscription URL, built from the payload's did.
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
    queryFn: () => fetchForYou(),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? FOR_YOU_STALE_TIME : 0,
    gcTime: FOR_YOU_GC_TIME,
    // See activityQuery: a refocus is not a new visit, and re-reading this on
    // every one would be the most expensive habit in the app.
    refetchOnWindowFocus: false,
  })
}

// How long a write holds the landing re-read before dispatching it. Long enough
// that one interaction's writes coalesce into one read — /welcome patches the
// follow list and invalidates the feeds in the same click — and far shorter than
// any navigation back to the page it is warming. Deliberately not long enough to
// coalesce writes made seconds apart: each of those re-arms a warm-up on purpose.
// Exported for the tests that wait it out.
export const FOR_YOU_REFETCH_DELAY_MS = 300

// The one pending dispatch per cache, so a burst of writes costs the single read
// that knows them all rather than one read per write.
const pendingForYouRefetch = new WeakMap<
  QueryClient,
  ReturnType<typeof setTimeout>
>()

// Re-read the viewer's unmounted For You landing payload now rather than
// leaving it for the next arrival: For You is the first page of every visit, so
// "stale until the navigation reads through" meant the most prominent page
// repainted only after its heaviest read.
//
// Exactly the viewer's unfiltered entry, never the prefix. Filtered entries are
// one per filter state tried, so re-reading each would fan one save out into a
// dozen feed reads, and the prefix can hold the signed-out or a previous
// account's entry — which fetchForYou would answer for whoever the cookie is
// *now*, parking the current payload under a foreign key.
//
// Only inactive entries, since a mounted feed's refresh policy belongs to its
// callers, and only one worth keeping: fetchForYou does not reject on backend
// failure, it *resolves* a degraded payload, so during a store blip every
// confirmed write would re-run the whole read against the struggling backend.
//
// It cannot rule out the read itself coming back refused; staleTime 0 marks
// that and the next arrival corrects it.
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
      // Join a read already in flight instead of restarting it. Any pre-write read
      // on this entry was cancelled when the write invalidated it, so an in-flight
      // fetch here started after the write — a navigation's read-through racing the
      // timer — and already knows what this warm-up would ask for.
      { cancelRefetch: false },
    )
  }, FOR_YOU_REFETCH_DELAY_MS)
  pendingForYouRefetch.set(queryClient, timer)
}

// The same refusals, asked of every loaded page of the Earlier walk: any page
// degraded or answering for someone else refuses the whole entry, because the
// pages are one list and react-query refetches a stale infinite entry as a
// whole.
function earlierWorthKeeping(
  data: InfiniteData<EarlierFeedPayload> | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined) return false
  return data.pages.every((page) => payloadWorthKeeping(page, viewerDid))
}

// A stale infinite entry refetches every page it holds, strictly in sequence,
// each one paying the Earlier walk's own PDS reads — so a write that stales the
// walk first trims it to its head, and the re-read costs one round trip. The
// viewer walks deeper history again on demand, exactly as they did the first
// time.
function trimEarlierWalk(
  queryClient: QueryClient,
  viewerDid: string | null,
): void {
  queryClient.setQueryData<InfiniteData<EarlierFeedPayload, string | null>>(
    forYouEarlierQuery(viewerDid).queryKey,
    // undefined bails the update out entirely: setQueryData counts as a fresh
    // success, so a no-op "trim" after (or before) an invalidation would wipe
    // the invalidated mark off an entry it changed nothing about.
    (prev) =>
      prev && prev.pages.length > 1
        ? {
            pages: prev.pages.slice(0, 1),
            pageParams: prev.pageParams.slice(0, 1),
          }
        : undefined,
  )
}

// The feed's past half (VEN-1103), one page per fetch: its own entry under the
// same prefix as forYouQuery, so invalidateCuratedFeeds and patchFollowedVenues
// reach it, and under its own suspense boundary on the page, so the upcoming
// half paints without waiting for it. Keyed by viewer like everything else
// here.
export function forYouEarlierQuery(viewerDid: string | null) {
  return infiniteQueryOptions({
    queryKey: [...FOR_YOU_QUERY_PREFIX, viewerDid ?? '', 'earlier'] as const,
    queryFn: ({ pageParam }) =>
      fetchForYouEarlier({ data: pageParam ? { cursor: pageParam } : {} }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: (query) =>
      earlierWorthKeeping(query.state.data, viewerDid) ? FOR_YOU_STALE_TIME : 0,
    gcTime: FOR_YOU_GC_TIME,
    refetchOnWindowFocus: false,
  })
}

// For You's feed under a filter. Its own entry beside forYouQuery's, which keeps
// answering the activity column and the rail, so a search box doesn't re-read them
// per keystroke. Under the same prefix, so invalidateCuratedFeeds reaches it, and
// with the same refusals.
function forYouFilteredKey(viewerDid: string | null) {
  return [...FOR_YOU_QUERY_PREFIX, viewerDid ?? '', 'filtered'] as const
}

export function forYouFilteredQuery(
  viewerDid: string | null,
  filters: EventFilters,
) {
  return queryOptions({
    queryKey: [...forYouFilteredKey(viewerDid), filters] as const,
    queryFn: () => fetchForYouFiltered({ data: filters }),
    staleTime: (query) =>
      query.state.data && feedWorthKeeping(query.state.data, viewerDid)
        ? FOR_YOU_STALE_TIME
        : 0,
    refetchOnWindowFocus: false,
  })
}

// The Saved page's payload (VEN-1000). Its own entry rather than a selector over
// forYouQuery's: the two reads answer different questions and cost different
// amounts — this one is a bookmark walk and a point read, where For You adds a
// Bluesky follow walk and two appview fetches — so sharing an entry would make
// opening Saved pay for a page it isn't.
const SAVED_QUERY_PREFIX = ['saved'] as const

// As everywhere else here: a deferred re-read, not a prevented one.
const SAVED_STALE_TIME = 30_000

// The same two refusals forYouQuery documents, for the same reasons: a degraded
// payload is a page saying it couldn't be loaded, and one that disagrees with the
// header about who is looking would stick under a key the root loader never
// changes. The DID and not just signed-in-ness, or an account switched in another
// tab leaves one person's saved list — and their calendar subscription URL — under
// the other's handle.
function savedWorthKeeping(
  data: SavedPayload | undefined,
  viewerDid: string | null,
): boolean {
  return data !== undefined && payloadWorthKeeping(data, viewerDid)
}

export function savedQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...SAVED_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: () => fetchSaved(),
    staleTime: (query) =>
      savedWorthKeeping(query.state.data, viewerDid) ? SAVED_STALE_TIME : 0,
    // A refocus is not a new visit, and this read walks the viewer's whole
    // bookmark collection on their PDS.
    refetchOnWindowFocus: false,
  })
}

// What a confirmed save or follow has to reach: both cached feeds are composed
// out of exactly what these writes change, so without this, following a venue
// shows a feed that doesn't know about it for the rest of the window.
//
// `refetchType: 'none'`, not the default: an active entry would re-read
// immediately, so starring three items would run three whole fetchForYou reads
// while the viewer watches. Marking it invalid makes this read-your-writes on
// *arrival*, since the loaders are fetchQuery. The unmounted For You landing
// payload is the one exception.
//
// Cancel first: a read that started before this write resolves afterwards and
// dispatches success, which clears the invalidation and restamps the entry
// fresh. Only entries that already hold something — query-core resolves a
// reverted cancel *to* the previous data and rethrows when there is none, so
// cancelling a first load would reject a route loader with no errorComponent.
//
// By prefix, because these controls render for whoever is signed in, and
// passing a DID would be one more way to invalidate the wrong entry.
export function invalidateCuratedFeeds(queryClient: QueryClient): void {
  // The discovery entry is in here for follows specifically: the rail is a list of
  // venues to follow, and the onboarding payload it is built from carries the
  // viewer's follow list. Without this, following from a venue or event page leaves
  // the rail (and /welcome, which reads the same entry) offering that venue for the
  // rest of its five-minute window. A follow made *in* the rail does not come
  // through here — see patchFollowedVenues.
  // Whose landing feed to warm: the viewer the header knows, read from the session
  // entry the root route primes on every document. The invalidation below stays
  // prefix-wide on purpose — a wrong guess there loses a write, where here it would
  // only misdirect a warm-up read. No session entry means no warm-up at all: the
  // writes that reach this are sign-in gated, so an absent entry is a gap, and
  // warming the signed-out key would burn the heaviest read on an entry no
  // signed-in landing paints from. The Earlier walk is trimmed before the
  // invalidation (a setQueryData after it would clear the mark), so its re-read
  // costs one page.
  const viewer = queryClient.getQueryData(sessionQuery().queryKey)
  if (viewer) trimEarlierWalk(queryClient, viewer.did)
  for (const queryKey of [
    FOR_YOU_QUERY_PREFIX,
    ACTIVITY_QUERY_PREFIX,
    SAVED_QUERY_PREFIX,
    DISCOVERY_QUERY_PREFIX,
    FOLLOW_SUGGESTIONS_QUERY_PREFIX,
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
 * Record one or more confirmed venue follows in every cached payload that carries
 * a follow list (VEN-1032).
 *
 * The patch makes every cached copy of the list agree at once, so a control
 * reading any of them says the same thing. It says nothing about the events the
 * follow brings in, which only a read can — so the feeds composed from the follow
 * list are re-read too, and a venue followed from the rail beside For You has its
 * events in the feed straight away. That can move what the viewer was looking at,
 * which is the price of the feed being right. Not invalidateCuratedFeeds, which
 * would wait for the next navigation.
 *
 * Every entry, not just the one the click came from: the rail and /welcome read
 * the same list through different keys, and the For You payload carries its own
 * copy.
 *
 * A list rather than one DID, because /welcome follows a whole pack at once and
 * reads the onboarding payload through the same entry the rail does.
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
  // Every filter state the viewer has visited: each holds its own copy of the list,
  // and one left behind would be read back as the truth when the filter is cleared
  // and brought again.
  queryClient.setQueriesData<FeedPayload>(
    { queryKey: forYouFilteredKey(viewerDid) },
    (prev) =>
      prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  queryClient.setQueryData(discoveryQuery(viewerDid).queryKey, (prev) =>
    prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  // The mounted feed re-reads now, and every other entry on the next visit —
  // except the unmounted landing payload, which re-reads now too (see
  // refetchForYouFeed). invalidateQueries restarts a mounted read already in
  // flight, so a run of follows costs one answer that knows them all; an unmounted
  // read in flight nothing restarts, and landing later it would clear the
  // invalidation, so it is cancelled first. The Earlier walk is trimmed before
  // the prefix-wide invalidation reaches it, so its re-read is one page.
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
  // Stale rather than patched: pins can't be derived from a follow list. The map
  // shows the new set the next time it is opened.
  void queryClient.invalidateQueries({
    queryKey: MAP_EVENTS_QUERY_PREFIX,
    refetchType: 'none',
  })
  // An unfollow re-reads the suggestions now, because the server left that account
  // out of the list the rail holds and no patch can put it back. A follow only
  // marks them stale: the rail already filters a followed account out, and a
  // re-read would drop the row whose pill was just used, which has to stay so the
  // follow can be undone. Disabled entries (below xl) are not refetched.
  void queryClient.invalidateQueries({
    queryKey: FOLLOW_SUGGESTIONS_QUERY_PREFIX,
    refetchType: following ? 'none' : 'active',
  })
}

import { queryOptions } from '@tanstack/react-query'
import {
  ACTIVITY_QUERY_PREFIX,
  isVenueActivityKey,
} from '#/lib/activity/queries'
import { MAP_EVENTS_QUERY_PREFIX } from '#/lib/map/queries'
import {
  DISCOVERY_QUERY_PREFIX,
  FOLLOW_SUGGESTIONS_QUERY_PREFIX,
  discoveryQuery,
} from '#/lib/onboarding/queries'
import { fetchForYou, fetchForYouFiltered, fetchSaved } from './functions'
import type { QueryClient } from '@tanstack/react-query'
import type { EventFilters } from '#/lib/events/types'
import type { FeedPayload, ForYouPayload, SavedPayload } from './functions'

// For You's whole payload — the personal feed and the activity column beside
// it, which fetchForYou answers in one round trip.
//
// Through the shared query cache rather than straight out of the route
// loader: "For You" is the landing page and the first header tab, so with
// `defaultPreload: 'intent'` every hover over it ran this read and threw the
// answer away, and the click that followed paid for all of it again
// (VEN-860). See activityQuery for what "all of it" means.
//
// Keyed by viewer, like viewerEventStateQuery: this is the viewer's own saves
// and follows, and an entry that outlived a logout in the same tab would hand
// the next person the previous one's personal feed. Signed out the page is a
// hero beside the public activity column, which still has to be fetched.
const FOR_YOU_QUERY_PREFIX = ['for-you'] as const

// Matches the store's own refresh cadence, same as the event feed's: it
// defers a re-read rather than preventing one, and the cached payload still
// paints immediately while that re-read runs.
const FOR_YOU_STALE_TIME = 30_000

// The same two exclusions activityQuery documents (including what a zero window
// costs under a fetchQuery loader), applied to both columns:
// either one degrading means the page is telling the viewer it couldn't be
// loaded, and a payload that disagrees with the header about who is looking
// (session restore degraded to null) is a signed-out hero and an unscoped
// activity column — which cached under a signed-in key would stick, because
// the root loader never changes that key.
function feedWorthKeeping(
  feed: FeedPayload,
  viewerDid: string | null,
): boolean {
  if (feed.degraded) return false
  // And a feed missing its friend leg (VEN-1017), for the same reason: it is
  // a page telling the viewer part of it couldn't be loaded, and nothing
  // retries it inside the window. Named rather than left to the activity
  // check below — both flags come off one failed walk today, so that check
  // does cover it, but a payload that carries the admission must not become
  // cacheable the day those two stop sharing a source.
  if (feed.friendsDegraded) return false
  // The DID, not just signed-in-ness, because this payload carries one: an
  // account switched in another tab leaves the root match's session behind
  // (staleTime Infinity, so it never re-reads), and the next read here answers
  // for whoever the cookie is now. Cached under the stale key that would be one
  // account's feed under the other's handle — and its calendar subscription
  // URL, which is built from feed.did.
  if ((feed.did ?? null) !== viewerDid) return false
  return feed.signedIn === (viewerDid !== null)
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
    // See activityQuery: a refocus is not a new visit, and re-reading this on
    // every one would be the most expensive habit in the app.
    refetchOnWindowFocus: false,
  })
}

// For You's feed under a filter. Its own entry beside forYouQuery's, which keeps
// answering the activity column and the rail, so a search box doesn't re-read
// them per keystroke. Under the same prefix, so invalidateCuratedFeeds reaches
// it, and with the same refusals.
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

// The Saved page's payload (VEN-1000). Its own entry rather than a selector
// over forYouQuery's: the two reads answer different questions and cost
// different amounts — this one is a bookmark walk and a point read, where For
// You adds a Bluesky follow walk and two appview fetches for the column beside
// it — so sharing an entry would make opening Saved pay for a page it isn't.
const SAVED_QUERY_PREFIX = ['saved'] as const

// As everywhere else here: a deferred re-read, not a prevented one.
const SAVED_STALE_TIME = 30_000

// The same two refusals forYouQuery documents, for the same reasons: a
// degraded payload is a page saying it couldn't be loaded, and one that
// disagrees with the header about who is looking would stick under a key the
// root loader never changes. The DID and not just signed-in-ness, because an
// account switched in another tab would otherwise leave one person's saved
// list cached under the other's handle — and under their calendar
// subscription URL, which is built from this DID.
function savedWorthKeeping(
  data: SavedPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined) return false
  if (data.degraded) return false
  if ((data.did ?? null) !== viewerDid) return false
  return data.signedIn === (viewerDid !== null)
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

// What a confirmed save or follow has to reach. Both cached feeds are composed
// out of exactly what these writes change: For You is "events you saved and
// venues you follow", and the activity feed is scoped by the viewer's followed
// venues (resolveScopedActivity's venueDids) with their saves as its stars.
// Without this, saving an event and then opening either tab shows a feed that
// doesn't know about it for the rest of the window — and the star can't
// self-correct, because SocialActions seeds it from the payload at mount.
//
// `refetchType: 'none'`, which is not the default: an active entry would
// otherwise re-read immediately, so starring three items in the activity
// column would run three whole fetchForYou reads — follow walk, appview
// fetches and all — while the viewer watches. Marking it invalid instead makes
// this read-your-writes *on arrival*: the loaders are fetchQuery, so the next
// navigation to either route reads through, and until then the page the viewer
// is on keeps painting what it already has, with the control they clicked
// already showing the new state locally.
//
// Cancel first, the way patchViewerEventState does (VEN-845). A read that
// started before this write resolves afterwards and dispatches success, which
// clears the invalidation this just set and restamps the entry as fresh — so
// the write would be missing from the feed for a whole window with nothing left
// to repair it. Only entries that already hold something, though: query-core
// resolves a reverted cancel *to* the previous data and rethrows when there is
// none, so cancelling a first load would reject the route loader awaiting it,
// and neither feed route has an errorComponent. A read that cold can't be
// cancelled, which leaves exactly one narrow window — a first load that started
// before the write and lands after it holds a pre-write payload as fresh — with
// the same 30s bound as everything else here.
//
// By prefix, because the controls that call this are rendered for whoever is
// signed in, and making them pass a DID would be one more way to invalidate
// the wrong entry. At most one viewer's entries plus the signed-out one exist
// in a session, and for those the cancel costs a re-read they were about to be
// told to do anyway.
//
// The saved list is in here for the most direct reason of all: it *is* the
// viewer's bookmarks. Unsaving an event from its page and then opening Saved
// would otherwise show it still listed for the rest of the window, and
// nothing would come along to correct it.
export function invalidateCuratedFeeds(queryClient: QueryClient): void {
  // The discovery entry is in here for follows specifically: the rail is a
  // list of venues to follow, and the onboarding payload it is built from
  // carries the viewer's follow list. Without this, following from a venue
  // or event page leaves the rail (and /welcome, which reads the same
  // entry) offering that venue for the rest of its five-minute window. The
  // pill on a card does *not* come through here — see patchFollowedVenues.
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
}

/**
 * Record one or more confirmed venue follows in every cached payload that
 * carries a follow list (VEN-1032).
 *
 * The patch makes every pill agree at once. It says nothing about the events
 * the follow brings in, which only a read can: so the feeds composed from the
 * follow list are re-read too, and a venue followed on For You has its events
 * on the page straight away. That can move the card the viewer just acted on,
 * which is the price of the feed being right. Not invalidateCuratedFeeds, which
 * leaves a mounted feed as it is and would wait for the next navigation.
 *
 * All of them, because a venue can be offered in both places at once — the
 * rail suggests venues, and a saved event from one of those puts a
 * card for it in the feed. Patching only the surface that was clicked
 * leaves the other one still saying "Follow" for the rest of its window.
 *
 * A list rather than one DID, because /welcome follows a whole pack at
 * once and reads the onboarding payload through the same entry the rail
 * does: without this its own screen would re-seed from a payload that does
 * not know about the follow it just made.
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
  // Every filter state the viewer has visited, so the pill says the same thing
  // after the filter is changed or cleared and brought back.
  queryClient.setQueriesData<FeedPayload>(
    { queryKey: forYouFilteredKey(viewerDid) },
    (prev) =>
      prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  queryClient.setQueryData(discoveryQuery(viewerDid).queryKey, (prev) =>
    prev ? { ...prev, followedDids: next(prev.followedDids) } : prev,
  )
  // The mounted feed re-reads now, and every other entry on the next visit.
  // invalidateQueries restarts a mounted read already in flight, so a run of
  // follows costs one answer that knows them all; an unmounted read in flight
  // nothing restarts, and landing later it would clear the invalidation, so it
  // is cancelled (see invalidateCuratedFeeds for why only with data held).
  //
  // The account-scoped activity entries are carved out: their scope is the
  // publisher, not the viewer's graph, so a follow cannot change them — and
  // the event page mounts one right beside the rail these follows are clicked
  // on, where this sweep's active refetch would re-pay the whole read per
  // click. They still ride invalidateCuratedFeeds for the saves they do carry.
  for (const queryKey of [FOR_YOU_QUERY_PREFIX, ACTIVITY_QUERY_PREFIX]) {
    void queryClient.cancelQueries({
      queryKey,
      type: 'inactive',
      predicate: (query) =>
        query.state.data !== undefined && !isVenueActivityKey(query.queryKey),
    })
    void queryClient.invalidateQueries({
      queryKey,
      predicate: (query) => !isVenueActivityKey(query.queryKey),
    })
  }
  // Stale rather than patched: pins can't be derived from a follow list. The
  // map shows the new set the next time it is opened.
  void queryClient.invalidateQueries({
    queryKey: MAP_EVENTS_QUERY_PREFIX,
    refetchType: 'none',
  })
  // An unfollow re-reads the suggestions now, because the server left that
  // account out of the list the rail holds and no patch can put it back. A follow
  // only marks them stale: the rail already filters a followed account out, and a
  // re-read would drop the row whose pill was just used, which has to stay so the
  // follow can be undone. Disabled entries (below xl) are not refetched.
  void queryClient.invalidateQueries({
    queryKey: FOLLOW_SUGGESTIONS_QUERY_PREFIX,
    refetchType: following ? 'none' : 'active',
  })
}

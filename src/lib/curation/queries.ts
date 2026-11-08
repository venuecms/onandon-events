import { queryOptions } from '@tanstack/react-query'
import { ACTIVITY_QUERY_PREFIX } from '#/lib/activity/queries'
import { sessionQuery } from '#/lib/auth/session-query'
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

// How long the landing payload is kept once nothing is mounted on it
// (VEN-1069). Under the default five minutes, reading another tab for a
// while collects this entry, and the return to the app's front door pays its
// heaviest read behind a suspense fallback. Held longer, that return paints
// the last feed at once and staleTime's background re-read corrects it. The
// staleness rules are untouched — an answer worthKeeping refuses goes stale
// immediately — so longer retention never extends how long a wrong answer is
// *trusted*. It does widen the window in which a refused answer still
// *exists* to repaint for the length of the read that corrects it; that is
// the route loader's documented trade, taken here at the same price.
const FOR_YOU_GC_TIME = 30 * 60_000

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
    gcTime: FOR_YOU_GC_TIME,
    // See activityQuery: a refocus is not a new visit, and re-reading this on
    // every one would be the most expensive habit in the app.
    refetchOnWindowFocus: false,
  })
}

// How long a write holds the landing re-read before dispatching it. Long
// enough that one interaction's writes coalesce into one read — /welcome
// patches the follow list and invalidates the feeds in the same click, and
// a pack follow must not pay fetchForYou twice — and far shorter than any
// navigation back to the landing page it is warming. Deliberately not long
// enough to coalesce writes made seconds apart: each of those re-arms a
// warm-up on purpose, so the quick "follow, then straight to For You" hop
// finds the feed already fresh. Exported for the tests that wait it out.
export const FOR_YOU_REFETCH_DELAY_MS = 300

// The one pending dispatch per cache, so a burst of writes costs the single
// read that knows them all rather than one read per write.
const pendingForYouRefetch = new WeakMap<
  QueryClient,
  ReturnType<typeof setTimeout>
>()

// Re-read the viewer's unmounted For You landing payload now, instead of
// leaving it marked for the next arrival to read through (VEN-1069). For You
// is the first page of every visit, so it alone gets this treatment: "stale
// until the navigation reads through" meant the most prominent page in the
// app repainted only after its heaviest read, every time a save or follow
// was made elsewhere. Re-read in the background, the return paints a fresh
// feed from cache.
//
// Exactly the viewer's unfiltered entry, never the prefix. The filtered
// entries are one per filter state the viewer has tried, and re-reading each
// per write would fan a single save out into a dozen feed reads — they stay
// marked and read through on return, as before. And the prefix can also
// hold the signed-out entry or a previous account's (nothing clears those on
// logout; the per-viewer keys exist because of that): fetchForYou answers
// for whoever the cookie is *now*, so refetching a foreign key would both
// waste the app's heaviest read on an entry staleTime refuses anyway and
// park the current account's payload under the other key.
//
// Only inactive entries — a mounted feed's refresh policy belongs to the
// callers — and only one holding an answer worth keeping. worthKeeping
// rather than a bare has-data check, because fetchForYou does not reject on
// backend failure, it *resolves* a degraded payload: during a store blip
// every confirmed write would otherwise re-run the whole read against the
// struggling backend, per write, to refresh an entry the next arrival reads
// through regardless. The status guard covers the other failure shape — a
// transport rejection that left earlier data behind.
//
// What this cannot rule out is the read itself coming back refused — a
// degrade mid-flight, or the cross-tab account switch above happening to
// the viewer's own key. That answer is stored, exactly as an arrival's
// read-through would have stored it; staleTime 0 marks it and the next
// arrival corrects it after painting it for the length of the read — the
// same documented trade as the route loader's unawaited prefetch.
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
      // Join a read already in flight instead of restarting it. By this
      // point any pre-write read on this entry was cancelled when the write
      // invalidated it, so an in-flight fetch here started after the write
      // — a navigation's read-through racing the timer — and already knows
      // what this warm-up would go ask for.
      { cancelRefetch: false },
    )
  }, FOR_YOU_REFETCH_DELAY_MS)
  pendingForYouRefetch.set(queryClient, timer)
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
// venues (resolveScopedActivity's venueDids). Without this, following a venue
// and then opening either tab shows a feed that doesn't know about it for the
// rest of the window.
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
// One exception: the unmounted For You landing payload is re-read now rather
// than left for its arrival to read through — see refetchForYouFeed.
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
  // entry) offering that venue for the rest of its five-minute window. A
  // follow made *in* the rail does not come through here — see
  // patchFollowedVenues.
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
  // Whose landing feed to warm: the viewer the header knows, read from the
  // session entry the root route primes on every document. The invalidation
  // above stays prefix-wide on purpose — a wrong guess there loses a write;
  // here it would only misdirect a warm-up read, but the entry being warmed
  // is personal, so it still has to be the right one. No session entry means
  // no warm-up at all: the writes that reach this are sign-in gated, so an
  // absent entry is a gap (logout mid-flight, an unprimed cache), and
  // warming the signed-out key would burn the heaviest read on an entry no
  // signed-in landing paints from.
  const viewer = queryClient.getQueryData(sessionQuery().queryKey)
  if (viewer) refetchForYouFeed(queryClient, viewer.did)
}

/**
 * Record one or more confirmed venue follows in every cached payload that
 * carries a follow list (VEN-1032).
 *
 * The patch makes every cached copy of the list agree at once, so a control
 * reading any of them says the same thing. It says nothing about the events
 * the follow brings in, which only a read can: so the feeds composed from the
 * follow list are re-read too, and a venue followed from the rail beside For
 * You has its events in the feed straight away. That can move what the viewer
 * was looking at, which is the price of the feed being right. Not
 * invalidateCuratedFeeds, which leaves a mounted feed as it is and would wait
 * for the next navigation.
 *
 * Every entry, not just the one the click came from. The rail and /welcome
 * read the same list through different keys, and the For You payload carries
 * its own copy — patching one leaves another still offering to follow a venue
 * that is already followed, for the rest of its window.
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
  // Every filter state the viewer has visited: each holds its own copy of the
  // list, and one left behind would be read back as the truth when the filter
  // is cleared and brought again.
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
  // flight, so a run of follows costs one answer that knows them all; an
  // unmounted read in flight nothing restarts, and landing later it would
  // clear the invalidation, so it is cancelled first (see
  // invalidateCuratedFeeds for why only with data held) — which for the
  // landing payload is also what keeps a pre-follow read from landing after
  // the fresh one and overwriting it.
  for (const queryKey of [FOR_YOU_QUERY_PREFIX, ACTIVITY_QUERY_PREFIX]) {
    void queryClient.cancelQueries({
      queryKey,
      type: 'inactive',
      predicate: (query) => query.state.data !== undefined,
    })
    void queryClient.invalidateQueries({ queryKey })
  }
  refetchForYouFeed(queryClient, viewerDid)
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

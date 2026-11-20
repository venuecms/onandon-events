import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { fetchVenueEvents, fetchVenueNews, fetchVenueProfile } from './api'

// Both halves of what a venue page reads publicly, in the shared query cache.
// That is what makes `defaultPreload: 'intent'` worth anything here — the
// router's preload on hover and the loader run on click are the same cache
// entry, so the click pays nothing (see eventDetailQuery for the same note).
// Neither of these may ever read the session: a cache entry is shared across
// viewers, and the venue page's viewer state has its own server fn.
//
// The split's cost, accepted: two server fns means two order-index scans on an
// uncached load where the one payload did one (and a DID this app does not
// know pays both before its 404, which is deliberately not edge-cached so a
// venue's first event is not answered "unknown" for the whole window). Both
// are string scans, both are bounded, and the repeat views they buy cost
// nothing at all — a DID-keyed index is the fix if this ever shows up in
// production numbers. See loadVenueEventsPage.

// Venue identity. A rename or a claim is rare and lands through an explicit
// invalidation (VenueClaimForm), so this can sit stale. An unknown venue is a
// 404 the route's loader decides from this entry, and that one must not linger:
// the venue's first event could land at any moment.
export function venueProfileQuery(did: string) {
  return queryOptions({
    queryKey: ['venue', did],
    queryFn: ({ signal }) => fetchVenueProfile({ did }, { signal }),
    staleTime: (query) =>
      query.state.data?.known === false ? 0 : PUBLIC_READ_STALE_TIME,
  })
}

// The venue's events, paged the way the index feed is: the loader primes the
// first page for SSR and the component appends the rest through the same
// cache, so back-navigation restores every page loaded so far. staleTime
// defers — not prevents — the serial all-pages refetch react-query performs
// when a stale infinite query remounts.
//
// That refetch is what makes the per-page index scan above compound: coming
// back to a deeply-scrolled venue past the staleTime re-walks every loaded
// page in sequence, so ten pages are ten whole-index scans before paint. The
// bound is the fix (a DID-keyed index), not maxPages — without a
// getPreviousPageParam that would silently drop the pages it trims, and
// back-navigation restoring the scroll is the reason this is an infinite
// query at all.
export function venueEventsInfiniteQuery(did: string) {
  return infiniteQueryOptions({
    queryKey: ['venue-events', did],
    queryFn: ({ pageParam, signal }) =>
      fetchVenueEvents({ did, cursor: pageParam ?? undefined }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

// The event page's "More events" column (VEN-1037): one bounded page,
// deliberately NOT venueEventsInfiniteQuery. A stale infinite entry's
// remount re-walks every page the viewer ever loaded on the venue page in
// sequence (see the compounding note above), which the venue page accepts
// for scroll restoration — but this column shows at most a handful of
// cards, and inheriting a deep scroll session's N whole-index scans for a
// teaser is the wrong trade. The cost of the separate entry is one page
// fetched twice when the viewer goes on to the venue page; the first page
// is upcoming-first, so a small limit covers what the column can show.
export function venueEventsPreviewQuery(did: string, limit: number) {
  return queryOptions({
    queryKey: ['venue-events-preview', did, limit] as const,
    queryFn: ({ signal }) => fetchVenueEvents({ did, limit }, { signal }),
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

// How long a degraded News answer may sit before a re-ask. Not 0: the
// loader prefetches this query, and the router re-runs loaders on every
// hover intent (defaultPreloadStaleTime 0) — a venue whose feed the appview
// refuses would otherwise re-pay the 4s-worst-case getAuthorFeed read per
// wiggle over any link to it, since neither cache layer keeps the degraded
// answer. Short, because the panel's promise is still "the next visit
// re-asks" — just not the next mouse movement.
const DEGRADED_NEWS_STALE_TIME = 30_000

// The venue's own Bluesky posts — the News rail (VEN-1075). Public like the
// two halves above, so it may share cache entries across viewers. A degraded
// answer is kept only briefly (see DEGRADED_NEWS_STALE_TIME): the next
// mount past that re-asks, which is all the rail's failure panel promises.
// No focus retry for the same reason as activityQuery — an appview that
// will not resolve this DID would re-pay the read on every tab switch and
// never answer differently.
export function venueNewsQuery(did: string) {
  return queryOptions({
    queryKey: ['venue-news', did],
    queryFn: ({ signal }) => fetchVenueNews({ did }, { signal }),
    staleTime: (query) =>
      query.state.data?.degraded
        ? DEGRADED_NEWS_STALE_TIME
        : PUBLIC_READ_STALE_TIME,
    refetchOnWindowFocus: false,
    // And not on reconnect, which would reopen the same hole the focus line
    // closes: flaky wifi parked on a degraded rail re-paying the 4s appview
    // read on every reconnect event.
    refetchOnReconnect: false,
  })
}

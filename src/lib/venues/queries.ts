import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { fetchVenueEvents, fetchVenueProfile } from './functions'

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
    queryFn: () => fetchVenueProfile({ data: { did } }),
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
    queryFn: ({ pageParam }) =>
      fetchVenueEvents({ data: { did, cursor: pageParam ?? undefined } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

// The event page's "More events from this account" strip (VEN-1037): the
// account's first page as a small client entry of its own, not the infinite
// one above. Mounting that shared entry would couple the strip to however
// deep the viewer once scrolled the venue page — react-query refetches every
// loaded page of a stale infinite query serially on remount, so a ten-page
// scroll history would be ten whole-index scans to paint a strip that only
// reads the first handful.
//
// The request itself is the default first page, exactly as the venue page
// asks for it — no limit param — so the two share one server-side cache
// entry (cache() keys on [did, cursor, limit]) and its count(*), and opening
// an event warms the venue page behind its "see all" link. A smaller limit
// looked cheaper and was flagged both ways in review; sharing the read-through
// entry wins: the strip's slice happens client-side either way, and the
// default page's headroom covers the collection-variant twins moreEventsFrom
// drops without any multiplier arithmetic here.
export function venueEventsStripQuery(did: string) {
  return queryOptions({
    queryKey: ['venue-events', did, 'strip'] as const,
    queryFn: () => fetchVenueEvents({ data: { did } }),
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { fetchVenueEvents, fetchVenueNews, fetchVenueProfile } from './api'
import type { CacheablePageSize } from '#/lib/events/page'

// Public reads only: these entries are shared across viewers, so none may
// touch the session.

// Can sit stale (claims invalidate it explicitly), but an unknown-venue 404
// must not linger: the venue's first event could land at any moment.
export function venueProfileQuery(did: string) {
  return queryOptions({
    queryKey: ['venue', did],
    queryFn: ({ signal }) => fetchVenueProfile({ did }, { signal }),
    staleTime: (query) =>
      query.state.data?.known === false ? 0 : PUBLIC_READ_STALE_TIME,
  })
}

// Infinite so back-navigation restores every loaded page. Remounting a stale
// entry refetches every page serially, which staleTime only defers.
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

// Deliberately not venueEventsInfiniteQuery: a teaser shouldn't inherit a deep
// scroll session's serial all-pages refetch.
export function venueEventsPreviewQuery(did: string, limit: CacheablePageSize) {
  return queryOptions({
    queryKey: ['venue-events-preview', did, limit] as const,
    queryFn: ({ signal }) => fetchVenueEvents({ did, limit }, { signal }),
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

// Not 0: loaders re-run on every hover intent, and a degraded answer isn't
// cached anywhere else, so each hover would re-pay the slow appview read.
const DEGRADED_NEWS_STALE_TIME = 30_000

// No focus refetch: an appview that can't resolve this DID won't answer
// differently on a tab switch.
export function venueNewsQuery(did: string) {
  return queryOptions({
    queryKey: ['venue-news', did],
    queryFn: ({ signal }) => fetchVenueNews({ did }, { signal }),
    staleTime: (query) =>
      query.state.data?.degraded
        ? DEGRADED_NEWS_STALE_TIME
        : PUBLIC_READ_STALE_TIME,
    refetchOnWindowFocus: false,
    // Flaky wifi would otherwise re-pay the read on every reconnect.
    refetchOnReconnect: false,
  })
}

import { infiniteQueryOptions } from '@tanstack/react-query'
import { fetchEvents } from './functions'
import type { EventFilters } from './types'

// Infinite query over the paginated feed, keyed by the filter state. The
// route loader primes the first page for SSR and the component appends pages
// through the same cache, so back-navigation restores every loaded page from
// cache. staleTime (matching the store's own refresh cadence) defers — not
// prevents — the serial all-pages refetch react-query performs when a stale
// infinite query remounts.
export function eventsInfiniteQuery(filters: EventFilters) {
  return infiniteQueryOptions({
    queryKey: ['events', filters],
    queryFn: ({ pageParam }) =>
      fetchEvents({ data: { ...filters, cursor: pageParam ?? undefined } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  })
}

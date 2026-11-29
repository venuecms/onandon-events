import { queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { fetchFollowedMapEvents, fetchMapEvents } from './api'
import type { EventFilters } from '#/lib/events/types'

export const MAP_EVENTS_QUERY_PREFIX = ['map-events'] as const

// The map's pin set, keyed by viewer and filter state. Keyed by viewer because
// a signed-in entry is built from that viewer's follows and must not outlive a
// logout in the same tab. The route loader primes it for SSR and the component
// reads the same cache entry, so changing a filter and coming back doesn't
// refetch. staleTime matches the feed's.
export function mapEventsQuery(
  viewerDid: string | null,
  filters: EventFilters,
) {
  return queryOptions({
    queryKey: [...MAP_EVENTS_QUERY_PREFIX, viewerDid, filters],
    queryFn: ({ signal }) =>
      viewerDid === null
        ? fetchMapEvents(filters, { signal })
        : fetchFollowedMapEvents(filters, { signal }),
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

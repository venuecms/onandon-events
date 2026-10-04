import { queryOptions } from '@tanstack/react-query'
import { fetchMapEvents } from './functions'
import type { EventFilters } from '#/lib/events/types'

// The map's pin set, keyed by filter state. The route loader primes it for
// SSR and the component reads the same cache entry, so changing a filter and
// coming back doesn't refetch. staleTime matches the feed's.
export function mapEventsQuery(filters: EventFilters) {
  return queryOptions({
    queryKey: ['map-events', filters],
    queryFn: () => fetchMapEvents({ data: filters }),
    staleTime: 30_000,
  })
}

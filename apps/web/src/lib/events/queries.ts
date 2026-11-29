import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { isDid } from '#/lib/url'
import { fetchVenueLabel } from '#/lib/venues/api'
import { fetchEvent, fetchEvents } from './api'
import type { EventFilters, VenueEvent } from './types'

// staleTime defers, not prevents, the serial all-pages refetch on remount.
export function eventsInfiniteQuery(filters: EventFilters) {
  return infiniteQueryOptions({
    queryKey: ['events', filters],
    queryFn: ({ pageParam, signal }) =>
      fetchEvents({ ...filters, cursor: pageParam ?? undefined }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
}

export type EventDetail = {
  event: VenueEvent
  venueLabel: string | null
}

// An error, not a cached `null`: a preloaded 404 would outlive the event
// arriving. Its own class so the route can tell it from a store outage.
export class EventNotFoundError extends Error {
  constructor(ref: { did: string; rkey: string }) {
    super(`No event at ${ref.did}/${ref.rkey}`)
    this.name = 'EventNotFoundError'
  }
}

// Viewer-independent, so hover preload and the click share one cache entry.
export function eventDetailQuery(ref: { did: string; rkey: string }) {
  return queryOptions({
    queryKey: ['event', ref.did, ref.rkey],
    queryFn: async ({ signal }): Promise<EventDetail> => {
      const event = await fetchEvent(ref, { signal })
      if (!event) throw new EventNotFoundError(ref)
      // After the event, not alongside: fetchEvent can fill a cold store the label then reads.
      if (!isDid(ref.did)) return { event, venueLabel: null }
      const venue = await fetchVenueLabel({ did: ref.did }, { signal }).catch(
        () => ({ label: null }) as const,
      )
      return { event, venueLabel: venue.label }
    },
    staleTime: PUBLIC_READ_STALE_TIME,
    // A missing event is an answer, not a transient failure.
    retry: false,
  })
}

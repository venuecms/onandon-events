import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { isDid } from '#/lib/url'
import { fetchVenueLabel } from '#/lib/venues/api'
import { fetchEvent, fetchEvents } from './api'
import type { EventFilters, VenueEvent } from './types'

// Infinite query over the paginated feed, keyed by the filter state. The
// route loader primes the first page for SSR and the component appends pages
// through the same cache, so back-navigation restores every loaded page from
// cache. staleTime defers — not prevents — the serial all-pages refetch
// react-query performs when a stale infinite query remounts.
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

// Thrown when the store has no event at (did, rkey), so the miss leaves the
// query in an error state instead of being cached as a successful `null` for
// the whole staleTime. That distinction matters here: with preload on intent,
// hovering a stale card is enough to plant a cache entry, and a 404 cached
// client-side would outlive the event actually arriving. react-query refetches
// an errored query on the next mount, so the retry is the next navigation.
// A distinct class, not a bare throw, so the route can tell a real 404 apart
// from the store being down — one is notFound(), the other has to surface.
export class EventNotFoundError extends Error {
  constructor(ref: { did: string; rkey: string }) {
    super(`No event at ${ref.did}/${ref.rkey}`)
    this.name = 'EventNotFoundError'
  }
}

// The public half of an event page — everything that is the same for every
// viewer, so it can live in the shared query cache. That is what makes
// `defaultPreload: 'intent'` worth anything here: the router's preload on
// hover and the loader run on click are the same cache entry, so the click
// pays nothing. (defaultPreloadStaleTime is 0 by design in a Start + Query
// app — the loader always re-runs, and query staleness is what decides
// whether that costs a round trip. A loader calling a server fn directly has
// no such cache, so preloading it just doubled the requests.)
export function eventDetailQuery(ref: { did: string; rkey: string }) {
  return queryOptions({
    queryKey: ['event', ref.did, ref.rkey],
    queryFn: async ({ signal }): Promise<EventDetail> => {
      const event = await fetchEvent(ref, { signal })
      if (!event) throw new EventNotFoundError(ref)
      // After the event, not alongside it: a cold store fills itself inside
      // fetchEvent, so resolving the label here reads the index that fill
      // produced instead of racing it — and a 404 pays nothing. The event
      // lookup is a point read, so the appview round trip inside this call
      // dominates either ordering. Only asked for DIDs the venue route (and
      // this fn's validator) will accept.
      if (!isDid(ref.did)) return { event, venueLabel: null }
      const venue = await fetchVenueLabel({ did: ref.did }, { signal }).catch(
        () => ({ label: null }) as const,
      )
      return { event, venueLabel: venue.label }
    },
    staleTime: PUBLIC_READ_STALE_TIME,
    // A missing event is an answer, not a transient failure — retrying it
    // three times just delays the 404.
    retry: false,
  })
}

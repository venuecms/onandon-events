import { createServerFn } from '@tanstack/react-start'
import { collectFacets, filterEvents, toEventFilters } from './filter'
import { searchStoredEvents } from './jetstream'
import { lookupEvent, toEventRef } from './lookup'
import { countEvents } from './store'
import type { EventFilters, VenueEvent } from './types'

export type EventFacets = ReturnType<typeof collectFacets>

export type EventsPayload = {
  events: VenueEvent[]
  facets: EventFacets
  total: number
}

export const fetchEvents = createServerFn({ method: 'GET' })
  .validator((data: EventFilters) => toEventFilters(data))
  .handler(async ({ data }): Promise<EventsPayload> => {
    // The store narrows by text/tag first (prefix index in redis), then the
    // residual filters (geo, mode, artist, location) run in memory. Facets
    // reflect the narrowed set, so pickers only offer refinements that still
    // have matches; total stays the global store count (cheap zCard).
    const matched = await searchStoredEvents(data)
    return {
      events: filterEvents(matched, data),
      facets: collectFacets(matched),
      total: await countEvents(),
    }
  })

export const fetchEvent = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<VenueEvent | null> => {
    return lookupEvent(data.did, data.rkey)
  })

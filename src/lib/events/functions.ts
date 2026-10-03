import { createServerFn } from '@tanstack/react-start'
import { cleanParam } from '#/lib/search'
import { collectFacets, filterEvents } from './filter'
import { getAllEvents } from './jetstream'
import { eventCollections } from './parse'
import { loadEventByUris } from './store'
import type { EventFilters, VenueEvent } from './types'

export type EventFacets = ReturnType<typeof collectFacets>

export type EventsPayload = {
  events: VenueEvent[]
  facets: EventFacets
  total: number
}

export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: cleanParam(data.tag),
    artist: cleanParam(data.artist),
    lat: cleanParam(data.lat),
    lng: cleanParam(data.lng),
    radius: cleanParam(data.radius),
  }
}

export const fetchEvents = createServerFn({ method: 'GET' })
  .validator((data: EventFilters) => toEventFilters(data))
  .handler(async ({ data }): Promise<EventsPayload> => {
    const all = await getAllEvents()
    return {
      events: filterEvents(all, data),
      facets: collectFacets(all),
      total: all.length,
    }
  })

// O(1) point lookup across the ingested collections; fall back to the
// full load (which also triggers a freshness check) only on a miss, e.g.
// a cold store hit directly on a detail URL.
export async function lookupEvent(
  did: string,
  rkey: string,
): Promise<VenueEvent | null> {
  const candidates = eventCollections().map(
    (collection) => `at://${did}/${collection}/${rkey}`,
  )
  const direct = await loadEventByUris(candidates)
  if (direct) return direct
  const all = await getAllEvents()
  return all.find((e) => e.did === did && e.rkey === rkey) ?? null
}

// Shared did/rkey coercion for server fns that address one event record.
export function toEventRef(data: { did: string; rkey: string }): {
  did: string
  rkey: string
} {
  return { did: String(data.did), rkey: String(data.rkey) }
}

export const fetchEvent = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<VenueEvent | null> => {
    return lookupEvent(data.did, data.rkey)
  })

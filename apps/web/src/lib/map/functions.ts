import { createServerFn } from '@tanstack/react-start'
import { eventFiltersInputSchema } from '@atoll/contracts'
import { getSession } from '#/lib/auth/session'
import { cache } from '@atoll/core/cache'
import { listFollowedDids } from '@atoll/core/curation/curation'
import { hasActiveFilters, hasGeoCoords } from '#/lib/events/filter'
import { ensureFresh } from '@atoll/core/events/jetstream'
import {
  countEvents,
  hasPlottableEvents,
  loadMapEvents,
  loadModes,
} from '@atoll/core/events/store'
import { cachePublicly } from '#/lib/http/public-cache'
import { toMapEventsPayload } from './points'
import type { EventFilters } from '#/lib/events/types'
import type { MapEventsData, MapEventsPayload } from './points'

// Only createServerFn values and types may be exported from this module: a
// plain export here would pin the redis store into the client bundle (see
// client-safe-imports.test.ts). The projection itself lives in ./points.

// An active geo filter also decides which coordinate of a multi-location event
// gets pinned: the one that put it in range.
function nearPoint(filters: EventFilters) {
  return hasGeoCoords(filters)
    ? { lat: filters.lat, lng: filters.lng }
    : undefined
}

// The index-wide numbers every response carries. Public, so it is cached.
function loadMapSummary() {
  return cache({
    type: 'mapEvents',
    params: ['summary'],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      await ensureFresh()
      const [total, modes] = await Promise.all([countEvents(), loadModes()])
      return { total, modes }
    },
  })
}

// What a viewer with no followed events gets. With no filter there is nothing
// to show yet, and the page asks for a location. With one, it is the public
// map of whatever matches.
async function readPublicMap(data: EventFilters): Promise<MapEventsPayload> {
  if (!hasActiveFilters(data)) {
    const summary = await loadMapSummary()
    return {
      ...summary,
      pins: [],
      matched: 0,
      plottable: 0,
      plotted: 0,
      scope: 'needs-location',
    }
  }
  const payload = await cache<MapEventsData>({
    type: 'mapEvents',
    params: [data],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      // Every filter is the feed's WHERE clause, so the map shows exactly the
      // set the feed would list, and its mode picker reads the same store-wide
      // set. Only the plottable rows cross the wire: the counts are computed in
      // SQL, and those rows leave their prose and media behind.
      await ensureFresh()
      const [{ events, matched, plottable }, summary] = await Promise.all([
        loadMapEvents(data, Date.now()),
        loadMapSummary(),
      ])
      return toMapEventsPayload(
        events,
        { ...summary, matched, plottable },
        nearPoint(data),
      )
    },
  })
  return { ...payload, scope: 'all' }
}

// The signed-out map. It reads no session, so a populated response can be
// pinned at the edge. An empty store may be seconds from filling (see
// fetchEvents), so an empty one is not.
export const fetchMapEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<MapEventsPayload> => {
    const payload = await readPublicMap(data)
    if (payload.total > 0) cachePublicly()
    return payload
  })

// The signed-in map: events from venues the viewer follows, with their filters
// applied. "Has followed events" ignores those filters, so a filter that
// matches nothing reads as an empty followed map rather than asking for a
// location. A viewer whose followed venues have nothing plottable falls through
// to the public read: if they counted as having followed events, sharing a
// location would still leave them with an empty map.
//
// Session-scoped, so nothing built from the follow list may reach Redis or the
// edge. `readPublicMap` only caches what it reads without one.
export const fetchFollowedMapEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<MapEventsPayload> => {
    const session = await getSession()
    if (!session) return readPublicMap(data)
    const followed = await listFollowedDids(session)
    if (!(await hasPlottableEvents(followed))) return readPublicMap(data)
    await ensureFresh()
    const [{ events, matched, plottable }, summary] = await Promise.all([
      loadMapEvents(data, Date.now(), followed),
      loadMapSummary(),
    ])
    return {
      ...toMapEventsPayload(
        events,
        { ...summary, matched, plottable },
        nearPoint(data),
      ),
      scope: 'followed',
    }
  })

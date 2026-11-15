import { createRoute } from '@hono/zod-openapi'
import {
  eventFiltersInputSchema,
  mapEventsPayloadSchema,
} from '@atoll/contracts'
import { cache } from '@atoll/core/cache'
import { hasActiveFilters, hasGeoCoords } from '@atoll/core/events/filter'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { countEvents, loadMapEvents, loadModes } from '@atoll/core/events/store'
import { toMapEventsPayload } from '@atoll/core/map/points'
import { publicCache } from '../cache-policy.ts'
import { problemSchema } from '../errors.ts'
import type { EventFilters, MapEventsData } from '@atoll/contracts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const PROBLEM = { 'application/problem+json': { schema: problemSchema } }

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

export const mapEventsRoute = createRoute({
  method: 'get',
  path: '/v1/map/events',
  tags: ['map'],
  summary: 'The public map for a set of filters',
  middleware: [publicCache()] as const,
  request: { query: eventFiltersInputSchema },
  responses: {
    200: {
      description:
        "The pins and the index-wide counts. `scope` is 'needs-location' when nothing is filtered — there is nothing to plot yet and the page asks for a location",
      content: { 'application/json': { schema: mapEventsPayloadSchema } },
    },
    400: { description: 'The filters did not parse', content: PROBLEM },
  },
})

export const mapEventsHandler: RouteHandler<
  typeof mapEventsRoute,
  ApiEnv
> = async (c) => {
  const filters = c.req.valid('query')
  const payload = await readPublicMap(filters)
  // The index-wide total, not the match count: an empty store may be seconds
  // from filling, while a filter that matches nothing against a populated one
  // is a real answer. So even a 'needs-location' response caches.
  if (payload.total > 0) c.var.cachePublicly()
  return c.json(payload, 200)
}

// With no filter there is nothing to show yet and the page asks for a
// location. With one, it is the public map of whatever matches.
async function readPublicMap(filters: EventFilters) {
  if (!hasActiveFilters(filters)) {
    const summary = await loadMapSummary()
    return {
      ...summary,
      pins: [],
      matched: 0,
      plottable: 0,
      plotted: 0,
      scope: 'needs-location' as const,
    }
  }
  const data = await cache<MapEventsData>({
    type: 'mapEvents',
    params: [filters],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      // Every filter is the feed's WHERE clause, so the map shows exactly the
      // set the feed would list, and its mode picker reads the same store-wide
      // set. Only the plottable rows cross the wire: the counts are computed
      // in SQL, and those rows leave their prose and media behind.
      await ensureFresh()
      const [{ events, matched, plottable }, summary] = await Promise.all([
        loadMapEvents(filters, Date.now()),
        loadMapSummary(),
      ])
      return toMapEventsPayload(
        events,
        { ...summary, matched, plottable },
        nearPoint(filters),
      )
    },
  })
  return { ...data, scope: 'all' as const }
}

import { createRoute } from '@hono/zod-openapi'
import {
  eventFiltersInputSchema,
  mapEventsPayloadSchema,
} from '@onandon/events-contracts'
import { readFollowedMapEvents } from '@onandon/events-core/map/read'
import { noStore } from '../cache-policy.ts'
import {
  BAD_REQUEST_PROBLEM,
  RATE_LIMIT_PROBLEM,
  json,
} from './viewer-route.ts'
import { SESSION_OPTIONAL } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

export const followedMapEventsRoute = createRoute({
  method: 'get',
  path: '/v1/map/events/followed',
  tags: ['map'],
  security: SESSION_OPTIONAL,
  summary: 'The map of events from venues the viewer follows',
  middleware: [noStore()],
  request: { query: eventFiltersInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json(
      'Pins, with `scope` saying whether they are the followed set or the public fallback',
      mapEventsPayloadSchema,
    ),
  },
})

/**
 * A viewer whose followed venues have nothing plottable falls through to the
 * public map, which is cached — but this route is not, and must not be: what
 * it answers depends on a follow list, including the fact that the fallback
 * was taken.
 */
export function registerMapRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(followedMapEventsRoute, async (c) =>
    c.json(
      await readFollowedMapEvents(c.var.viewerOrThrow, c.req.valid('query')),
      200,
    ),
  )
}

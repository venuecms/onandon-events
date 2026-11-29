import { createRoute } from '@hono/zod-openapi'
import {
  eventFiltersInputSchema,
  mapEventsPayloadSchema,
} from '@onandon/events-contracts'
import { loadPublicMap } from '@onandon/events-core/map/read'
import { publicCache } from '../cache-policy.ts'
import { problem } from './viewer-route.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Public leg only: the followed map is session surface, and `publicCache()` here makes reaching for a session throw.

export const mapEventsRoute = createRoute({
  method: 'get',
  path: '/v1/map/events',
  tags: ['map'],
  security: PUBLIC,
  summary: 'The public map for a set of filters',
  middleware: [publicCache()] as const,
  request: { query: eventFiltersInputSchema },
  responses: {
    200: {
      description:
        "The pins and the index-wide counts. `scope` is 'needs-location' when nothing is filtered — there is nothing to plot yet and the page asks for a location",
      content: { 'application/json': { schema: mapEventsPayloadSchema } },
    },
    400: problem(400, 'The filters did not parse'),
  },
})

export const mapEventsHandler: RouteHandler<
  typeof mapEventsRoute,
  ApiEnv
> = async (c) => {
  const payload = await loadPublicMap(c.req.valid('query'))
  // The index-wide total, not the match count, so even a 'needs-location' answer caches once the store is populated.
  if (payload.total > 0) c.var.cachePublicly()
  return c.json(payload, 200)
}

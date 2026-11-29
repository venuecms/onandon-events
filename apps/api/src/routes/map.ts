import { createRoute } from '@hono/zod-openapi'
import {
  eventFiltersInputSchema,
  mapEventsPayloadSchema,
} from '@onandon/events-contracts'
import { loadPublicMap } from '@onandon/events-core/map/read'
import { publicCache } from '../cache-policy.ts'
import { RATE_LIMIT_PROBLEM, problem } from './viewer-route.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// The public leg only. The followed map reads the viewer's follow list and is
// session surface, so it stays out — and this route carrying `publicCache()`
// is what makes reaching for a session on it a throw rather than a silently
// poisoned entry.

export const mapEventsRoute = createRoute({
  method: 'get',
  path: '/v1/map/events',
  tags: ['map'],
  security: PUBLIC,
  summary: 'The public map for a set of filters',
  middleware: [publicCache()] as const,
  request: { query: eventFiltersInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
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
  // The index-wide total, not the match count: an empty store may be seconds
  // from filling, while a filter that matches nothing against a populated one
  // is a real answer. So even a 'needs-location' response caches.
  if (payload.total > 0) c.var.cachePublicly()
  return c.json(payload, 200)
}

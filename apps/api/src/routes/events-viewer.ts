import { createRoute } from '@hono/zod-openapi'
import {
  createdEventSchema,
  createEventInputInputSchema,
  geocodeRequestInputSchema,
  geocodeResultSchema,
} from '@atoll/contracts'
import { requireSession } from '@atoll/core/auth/viewer'
import { createEvent } from '@atoll/core/events/create'
import { geocodePlaces } from '@atoll/core/geo/geocode'
import { noStore } from '../cache-policy.ts'
import { REQUEST_PROBLEMS, json, jsonBody, problem } from './viewer-route.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// The events surface's viewer-scoped half, in its own module because the reads
// next door carry the opposite cache policy (see no-public-cache.test.ts).

export const createEventRoute = createRoute({
  method: 'post',
  path: '/v1/events',
  tags: ['events'],
  summary: "Publish an event to the viewer's own repo",
  middleware: [noStore()],
  request: { body: jsonBody(createEventInputInputSchema) },
  responses: {
    ...REQUEST_PROBLEMS,
    422: problem('The index will not carry an event with that start date'),
    201: json('Where the record landed', createdEventSchema),
  },
})

// Signed in and uncacheable, like the compose it serves: the answers are
// public, but this endpoint spends a third-party geocoder's quota and an open
// one would let anyone spend it from this deployment's address. The sharing
// happens in core's read-through cache instead.
//
// A POST for a read, so the session check is reached rather than a cached URL
// answered — the same reason apps/web's server fn is one.
export const geocodeRoute = createRoute({
  method: 'post',
  path: '/v1/geocode',
  tags: ['events'],
  summary: 'Resolve an address to coordinates',
  middleware: [noStore()],
  request: { body: jsonBody(geocodeRequestInputSchema) },
  responses: {
    ...REQUEST_PROBLEMS,
    502: problem('The geocoding provider could not be reached'),
    200: json('The places that address might be', geocodeResultSchema),
  },
})

export function registerEventWriteRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(createEventRoute, async (c) =>
    c.json(await createEvent(c.var.viewerOrThrow, c.req.valid('json')), 201),
  )
  app.openapi(geocodeRoute, async (c) => {
    // Required for the reason above and then discarded: the lookup is not
    // about the viewer, only gated on there being one.
    await requireSession(c.var.viewerOrThrow, 'Sign in to look up an address')
    return c.json(await geocodePlaces(c.req.valid('json').query), 200)
  })
}

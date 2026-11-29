import { createRoute } from '@hono/zod-openapi'
import {
  createdEventSchema,
  createEventInputInputSchema,
  eventRefInputSchema,
  geocodeRequestInputSchema,
  geocodeResultSchema,
} from '@onandon/events-contracts'
import { SignInRequiredError } from '@onandon/events-core/errors'
import { createEvent } from '@onandon/events-core/events/create'
import { deleteOwnEvent } from '@onandon/events-core/events/delete'
import { geocodePlaces } from '@onandon/events-core/geo/geocode'
import { noStore } from '../cache-policy.ts'
import { CREATE_EVENT_EXAMPLE, GEOCODE_EXAMPLE } from '../examples.ts'
import {
  CSRF_PROBLEM,
  REQUEST_PROBLEMS,
  json,
  jsonBody,
  problem,
} from './viewer-route.ts'
import { SESSION_REQUIRED } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Separate from events.ts, whose reads carry the opposite cache policy.

export const createEventRoute = createRoute({
  method: 'post',
  path: '/v1/events',
  tags: ['events'],
  security: SESSION_REQUIRED,
  summary: "Publish an event to the viewer's own repo",
  middleware: [noStore()],
  request: {
    body: jsonBody(createEventInputInputSchema, CREATE_EVENT_EXAMPLE),
  },
  responses: {
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to add an event',
    }),
    422: problem(422, 'The index will not carry an event with that start date'),
    201: json('Where the record landed', createdEventSchema),
  },
})

/** 204 even when the store never had the row: that is no evidence the repo still holds the record. */
export const deleteEventRoute = createRoute({
  method: 'delete',
  path: '/v1/events/{did}/{rkey}',
  tags: ['events'],
  security: SESSION_REQUIRED,
  summary: "Delete an event from the viewer's own repo",
  middleware: [noStore()],
  request: { params: eventRefInputSchema },
  responses: {
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to delete an event',
    }),
    403: problem(
      403,
      'That event belongs to another account — or the cookie came from an origin this deployment does not trust',
    ),
    204: { description: 'The record and its index row are gone' },
  },
})

// Signed in and uncacheable: it spends a third-party geocoder's quota. A POST so the session check is
// reached rather than a cached URL answered.
export const geocodeRoute = createRoute({
  method: 'post',
  path: '/v1/geocode',
  tags: ['events'],
  security: SESSION_REQUIRED,
  summary: 'Resolve an address to coordinates',
  middleware: [noStore()],
  request: { body: jsonBody(geocodeRequestInputSchema, GEOCODE_EXAMPLE) },
  responses: {
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to look up an address',
    }),
    429: problem(429, 'This service is holding the provider’s rate ceiling'),
    502: problem(502, 'The geocoding provider could not be reached'),
    200: json('The places that address might be', geocodeResultSchema),
  },
})

export function registerEventWriteRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(createEventRoute, async (c) =>
    c.json(await createEvent(c.var.viewerOrThrow, c.req.valid('json')), 201),
  )
  app.openapi(deleteEventRoute, async (c) => {
    await deleteOwnEvent(c.var.viewerOrThrow, c.req.valid('param'))
    return c.body(null, 204)
  })
  app.openapi(geocodeRoute, async (c) => {
    // `viewerUser`, not `viewerOrThrow`: restoring the grant may refresh a token under its lock for a session this discards.
    if (!(await c.var.viewerUser())) {
      throw new SignInRequiredError('Sign in to look up an address')
    }
    return c.json(await geocodePlaces(c.req.valid('json').query), 200)
  })
}

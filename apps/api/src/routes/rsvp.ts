import { createRoute } from '@hono/zod-openapi'
import {
  eventRefInputSchema,
  rsvpInputInputSchema,
  viewerEventStateSchema,
  viewerRsvpSelectionSchema,
} from '@onandon/events-contracts'
import { submitRsvp } from '@onandon/events-core/rsvp/submit'
import { readViewerEventState } from '@onandon/events-core/viewer/read'
import { noStore } from '../cache-policy.ts'
import { RSVP_EXAMPLE } from '../examples.ts'
import {
  BAD_REQUEST_PROBLEM,
  CSRF_PROBLEM,
  NOT_FOUND_PROBLEM,
  RATE_LIMIT_PROBLEM,
  REQUEST_PROBLEMS,
  VIEWER_TAG,
  json,
  jsonBody,
  problem,
} from './viewer-route.ts'
import { SESSION_OPTIONAL, SESSION_REQUIRED } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const RSVP_TAG = 'rsvp'

export const rsvpRoute = createRoute({
  method: 'post',
  path: '/v1/rsvps',
  tags: [RSVP_TAG],
  security: SESSION_REQUIRED,
  summary: "Write, change or clear the viewer's RSVP for an event",
  middleware: [noStore()],
  request: { body: jsonBody(rsvpInputInputSchema, RSVP_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to RSVP',
    }),
    ...NOT_FOUND_PROBLEM,
    200: json('The selection after the write', viewerRsvpSelectionSchema),
  },
})

export const viewerEventStateRoute = createRoute({
  method: 'get',
  path: '/v1/events/{did}/{rkey}/viewer-state',
  tags: [RSVP_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: 'Everything on an event page that belongs to the viewer',
  middleware: [noStore()],
  request: { params: eventRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json(
      'The RSVP and curation halves, each with its own degraded flag',
      viewerEventStateSchema,
    ),
  },
})

export function registerRsvpRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(rsvpRoute, async (c) =>
    c.json(await submitRsvp(c.var.viewerOrThrow, c.req.valid('json')), 200),
  )

  // One round trip for both halves: two reads would pay the session restore —
  // a KV read and, worst case, a token refresh under the distributed lock —
  // twice for a single page.
  app.openapi(viewerEventStateRoute, async (c) =>
    c.json(
      await readViewerEventState(c.var.viewerOrThrow, c.req.valid('param')),
      200,
    ),
  )
}

import { createRoute } from '@hono/zod-openapi'
import {
  accountRefInputSchema,
  activityPayloadSchema,
} from '@onandon/events-contracts'
import {
  readAccountActivity,
  readActivity,
} from '@onandon/events-core/activity/read'
import { noStore } from '../cache-policy.ts'
import {
  BAD_REQUEST_PROBLEM,
  RATE_LIMIT_PROBLEM,
  json,
} from './viewer-route.ts'
import { SESSION_OPTIONAL } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const ACTIVITY_TAG = 'activity'

export const activityRoute = createRoute({
  method: 'get',
  path: '/v1/activity',
  tags: [ACTIVITY_TAG],
  security: SESSION_OPTIONAL,
  summary: 'What people the viewer cares about are doing',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json(
      'The activity column, or a degraded one when the friend walk failed',
      activityPayloadSchema,
    ),
  },
})

export const accountActivityRoute = createRoute({
  method: 'get',
  path: '/v1/accounts/{did}/activity',
  tags: [ACTIVITY_TAG],
  security: SESSION_OPTIONAL,
  summary: "One account's activity, the same for every viewer",
  middleware: [noStore()],
  request: { params: accountRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json('The account column', activityPayloadSchema),
  },
})

/**
 * The account read is intentionally unscoped, and must stay that way: the page
 * is about that account, and a viewer-scoped payload filtered down to it would
 * show a signed-in viewer *less* venue activity than a signed-out one.
 *
 * It still reads the session — to say whether the column is signed in, and to
 * put the viewer first in a card's name slots — so it is no more cacheable
 * than the personal one.
 */
export function registerActivityRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(activityRoute, async (c) =>
    c.json(await readActivity(c.var.viewerOrThrow), 200),
  )

  app.openapi(accountActivityRoute, async (c) =>
    c.json(
      await readAccountActivity(c.var.viewerOrThrow, c.req.valid('param')),
      200,
    ),
  )
}

import { createRoute, z } from '@hono/zod-openapi'
import {
  earlierFeedPayloadSchema,
  earlierInputInputSchema,
  eventFiltersInputSchema,
  feedPayloadSchema,
  followInputInputSchema,
  forYouPayloadSchema,
  saveInputInputSchema,
  savedPayloadSchema,
} from '@onandon/events-contracts'
import {
  readForYou,
  readForYouEarlier,
  readForYouFiltered,
  readSaved,
} from '@onandon/events-core/curation/for-you'
import { submitFollow, submitSave } from '@onandon/events-core/curation/submit'
import { noStore } from '../cache-policy.ts'
import { FOLLOW_EXAMPLE, FOR_YOU_EXAMPLE, SAVE_EXAMPLE } from '../examples.ts'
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

const CURATION_TAG = 'curation'

const savedResultSchema = z
  .object({ saved: z.boolean() })
  .meta({ id: 'SaveResult' })

const followResultSchema = z
  .object({ following: z.boolean() })
  .meta({ id: 'FollowResult' })

export const saveRoute = createRoute({
  method: 'post',
  path: '/v1/saves',
  tags: [CURATION_TAG],
  security: SESSION_REQUIRED,
  summary: "Bookmark an event in the viewer's repo, or remove the bookmark",
  middleware: [noStore()],
  request: { body: jsonBody(saveInputInputSchema, SAVE_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    ...NOT_FOUND_PROBLEM,
    200: json('The bookmark state after the write', savedResultSchema),
  },
})

export const followRoute = createRoute({
  method: 'post',
  path: '/v1/follows',
  tags: [CURATION_TAG],
  security: SESSION_REQUIRED,
  summary: 'Follow or unfollow a publishing venue',
  middleware: [noStore()],
  request: { body: jsonBody(followInputInputSchema, FOLLOW_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to follow venues',
    }),
    404: problem(404, 'The venue is not one this index knows', {
      detail: 'Venue not found',
    }),
    200: json('The follow state after the write', followResultSchema),
  },
})

export const savedRoute = createRoute({
  method: 'get',
  path: '/v1/saved',
  tags: [CURATION_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: 'The events the viewer has bookmarked',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json(
      'The saved list, or a degraded one when it could not be read',
      savedPayloadSchema,
    ),
  },
})

export const forYouRoute = createRoute({
  method: 'get',
  path: '/v1/feed/for-you',
  tags: [CURATION_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: "The viewer's feed, its activity column and its facets",
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json(
      'The upcoming half of the feed',
      forYouPayloadSchema,
      FOR_YOU_EXAMPLE,
    ),
  },
})

export const forYouEarlierRoute = createRoute({
  method: 'get',
  path: '/v1/feed/for-you/earlier',
  tags: [CURATION_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: "One page of the feed's past half",
  middleware: [noStore()],
  request: { query: earlierInputInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json('A page, with the cursor for the next', earlierFeedPayloadSchema),
  },
})

export const forYouFilteredRoute = createRoute({
  method: 'get',
  path: '/v1/feed/for-you/filtered',
  tags: [CURATION_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: "The viewer's feed narrowed by the feed filters",
  middleware: [noStore()],
  request: { query: eventFiltersInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json('The whole filtered feed, not a page', feedPayloadSchema),
  },
})

/**
 * None of these may carry `publicCache()`.
 *
 * Every one is built from the viewer's own bookmarks, follows and social
 * graph, so an entry held at the CDN is one viewer's saved events served to
 * another. The policy in cache-policy.ts makes that an error rather than a
 * convention — a route here that reached for it would throw on its first
 * request, not quietly ship.
 */
export function registerCurationRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(saveRoute, async (c) =>
    c.json(await submitSave(c.var.viewerOrThrow, c.req.valid('json')), 200),
  )

  app.openapi(followRoute, async (c) =>
    c.json(await submitFollow(c.var.viewerOrThrow, c.req.valid('json')), 200),
  )

  app.openapi(savedRoute, async (c) =>
    c.json(await readSaved(c.var.viewerOrThrow), 200),
  )

  app.openapi(forYouRoute, async (c) =>
    c.json(await readForYou(c.var.viewerOrThrow), 200),
  )

  app.openapi(forYouEarlierRoute, async (c) =>
    c.json(
      await readForYouEarlier(c.var.viewerOrThrow, c.req.valid('query')),
      200,
    ),
  )

  app.openapi(forYouFilteredRoute, async (c) =>
    c.json(
      await readForYouFiltered(c.var.viewerOrThrow, c.req.valid('query')),
      200,
    ),
  )
}

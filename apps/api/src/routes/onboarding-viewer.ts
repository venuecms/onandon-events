import { createRoute, z } from '@hono/zod-openapi'
import {
  discoveryPrefsPatchInputSchema,
  followPackInputInputSchema,
  onboardingViewerSchema,
} from '@onandon/events-contracts'
import {
  submitDiscoveryPrefs,
  submitFollowPack,
} from '@onandon/events-core/onboarding/submit'
import { readOnboardingViewer } from '@onandon/events-core/onboarding/viewer'
import { noStore } from '../cache-policy.ts'
import { FOLLOW_PACK_EXAMPLE, PREFS_EXAMPLE } from '../examples.ts'
import {
  CSRF_PROBLEM,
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

const ONBOARDING_TAG = 'onboarding'

const followPackResultSchema = z
  .object({ followedDids: z.array(z.string()) })
  .meta({ id: 'FollowPackResult' })

// Session-optional, and it declares no refusal at all: core degrades every
// part of this answer rather than failing it — a session it could not restore
// reads as signed out — so a signed-out caller gets a 200 saying so.
export const onboardingViewerRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding/viewer',
  tags: [ONBOARDING_TAG, VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: "The viewer's own half of the welcome screen",
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json(
      'Whether they are signed in, what they follow, and their saved picks',
      onboardingViewerSchema,
    ),
  },
})

export const prefsRoute = createRoute({
  method: 'post',
  path: '/v1/onboarding/prefs',
  tags: [ONBOARDING_TAG],
  security: SESSION_REQUIRED,
  summary: "Save the viewer's region and interests to their account",
  middleware: [noStore()],
  request: { body: jsonBody(discoveryPrefsPatchInputSchema, PREFS_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to save your picks',
    }),
    204: { description: 'The picks were written' },
  },
})

export const followPackRoute = createRoute({
  method: 'post',
  path: '/v1/onboarding/follow-pack',
  tags: [ONBOARDING_TAG],
  security: SESSION_REQUIRED,
  summary: 'Follow every venue in a starter pack the index still knows',
  middleware: [noStore()],
  request: { body: jsonBody(followPackInputInputSchema, FOLLOW_PACK_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to follow venues',
    }),
    404: problem(404, 'None of the pack is still in the index', {
      detail: 'Venue not found',
    }),
    200: json('The DIDs actually followed', followPackResultSchema),
  },
})

/**
 * The two submits are gated differently on purpose. Preferences are app-side
 * state in our own KV, so the app-session cookie is trust enough; following a
 * pack writes records into the viewer's repo, so it pays for the full session
 * restore like every other repo write.
 */
export function registerOnboardingRoutes(app: OpenAPIHono<ApiEnv>): void {
  // The catalog beside it is public and CDN-cached; this is the half that
  // cannot be, which is why they are two reads and not one payload.
  app.openapi(onboardingViewerRoute, async (c) =>
    c.json(await readOnboardingViewer(c.var.viewerOrThrow, c.req.raw), 200),
  )

  app.openapi(prefsRoute, async (c) => {
    await submitDiscoveryPrefs(await c.var.viewerUser(), c.req.valid('json'))
    return c.body(null, 204)
  })

  app.openapi(followPackRoute, async (c) =>
    c.json(
      await submitFollowPack(c.var.viewerOrThrow, c.req.valid('json')),
      200,
    ),
  )
}

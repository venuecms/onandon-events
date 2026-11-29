import { createRoute } from '@hono/zod-openapi'
import {
  claimInputInputSchema,
  venueClaimResultSchema,
  venuePageViewerSchema,
  venueRefInputSchema,
} from '@onandon/events-contracts'
import {
  readVenueViewer,
  submitVenueClaim,
} from '@onandon/events-core/venues/viewer'
import { noStore } from '../cache-policy.ts'
import { CLAIM_EXAMPLE } from '../examples.ts'
import { ApiError } from '../errors.ts'
import {
  BAD_REQUEST_PROBLEM,
  RATE_LIMIT_PROBLEM,
  REQUEST_PROBLEMS,
  json,
  jsonBody,
  problem,
} from './viewer-route.ts'
import { SESSION_OPTIONAL, SESSION_REQUIRED } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const VENUES_TAG = 'venues'

export const venueViewerRoute = createRoute({
  method: 'get',
  path: '/v1/venues/{did}/viewer',
  tags: [VENUES_TAG],
  security: SESSION_OPTIONAL,
  summary: "The viewer's own half of a venue page",
  middleware: [noStore()],
  request: { params: venueRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...BAD_REQUEST_PROBLEM,
    200: json(
      'Follow state, and ownership of this page',
      venuePageViewerSchema,
    ),
  },
})

export const venueClaimRoute = createRoute({
  method: 'post',
  path: '/v1/venues/{did}/claim',
  tags: [VENUES_TAG],
  security: SESSION_REQUIRED,
  summary: 'Claim a venue page by writing its presence record',
  middleware: [noStore()],
  request: {
    params: venueRefInputSchema,
    body: jsonBody(claimInputInputSchema, CLAIM_EXAMPLE),
  },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...REQUEST_PROBLEMS,
    401: problem(401, 'This endpoint needs a signed-in viewer', {
      detail: 'Sign in to claim a venue',
    }),
    403: problem(
      403,
      'Only the venue account itself can claim its page — or the cookie came from an origin this deployment does not trust',
    ),
    200: json('The presence the claim wrote', venueClaimResultSchema),
  },
})

/**
 * The public halves of a venue page — profile, events, news, label — are
 * session-free and CDN-cached in ./venues.ts. These two never are: one carries
 * the viewer's follow state and whose page it is, the other is a repo write.
 */
export function registerVenueRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(venueViewerRoute, async (c) =>
    c.json(
      await readVenueViewer(c.var.viewerOrThrow, c.req.valid('param')),
      200,
    ),
  )

  app.openapi(venueClaimRoute, async (c) => {
    const { did } = c.req.valid('param')
    const claim = c.req.valid('json')
    // The path names the venue and the body repeats it; a request where they
    // disagree is a client bug, and picking one silently would write the
    // presence onto whichever DID this handler happened to prefer.
    if (claim.did !== did) {
      throw new ApiError(
        400,
        'did_mismatch',
        'The claim body names a different venue than the path does.',
      )
    }
    return c.json(await submitVenueClaim(c.var.viewerOrThrow, claim), 200)
  })
}

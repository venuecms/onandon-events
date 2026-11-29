import { createRoute, z } from '@hono/zod-openapi'
import { completeOAuthCallback } from '@onandon/events-core/auth/callback'
import { buildClientMetadata } from '@onandon/events-core/auth/client-metadata'
import { oauthClientOrigin } from '@onandon/events-core/config'
import { contentOrigin } from './origin.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'
import { RATE_LIMIT_PROBLEM } from './viewer-route.ts'

// The two atproto OAuth endpoints an authorization server calls directly.
// Both paths are pinned by `buildClientMetadata`, which writes them into the
// document a PDS fetches — they are at the root of this service for that
// reason and cannot move.
//
// The client identity is the metadata URL, so it is the *origin* serving this
// that a PDS has on file. `OAUTH_CLIENT_ORIGIN` decides that origin — not
// `APP_URL`, because with this service proxied under the front end's hostname
// the identity stays on the front end's origin while this one is elsewhere.
// Pointing production at a new origin signs every viewer out; see DEPLOY.md.

export const clientMetadataRoute = createRoute({
  method: 'get',
  path: '/oauth/client-metadata.json',
  tags: ['auth'],
  security: PUBLIC,
  summary: 'The atproto OAuth client metadata document',
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description: 'The client metadata, as the atproto OAuth spec defines it',
      // The shape is the atproto OAuth spec's, not ours: pinning it here would
      // be this service claiming authority over a document the spec defines
      // and `buildClientMetadata` already types.
      content: {
        'application/json': { schema: z.record(z.string(), z.unknown()) },
      },
    },
  },
})

export function clientMetadataHandler(
  readClientOrigin: typeof oauthClientOrigin = oauthClientOrigin,
): RouteHandler<typeof clientMetadataRoute, ApiEnv> {
  // Authorization servers fetch this during every login; it's pure config, so
  // it never touches the session store.
  // The status is explicit because the route declares more than one response:
  // with a 429 on it too, `c.json` has a union to satisfy and cannot infer
  // which member this is.
  return (c) => c.json(buildClientMetadata(readClientOrigin()), 200)
}

export const oauthCallbackRoute = createRoute({
  method: 'get',
  path: '/oauth/callback',
  tags: ['auth'],
  security: PUBLIC,
  summary:
    'Finish the sign-in an authorization server is redirecting back from',
  responses: {
    ...RATE_LIMIT_PROBLEM,
    302: {
      description:
        'Always: on success to the destination sign-in started from, otherwise back to /login',
      headers: z.object({
        location: z.string(),
        'set-cookie': z.string().optional(),
      }),
    },
  },
})

export function oauthCallbackHandler(
  complete: typeof completeOAuthCallback = completeOAuthCallback,
): RouteHandler<typeof oauthCallbackRoute, ApiEnv> {
  return async (c) => {
    // Core never throws here: every failure is already a redirect to /login
    // carrying the destination the sign-in started with, because a viewer
    // stranded on a blank callback URL has no way back into the flow.
    const { location, setCookie } = await complete(c.req.raw)
    if (setCookie !== undefined) c.header('set-cookie', setCookie)
    // Resolved against the front end, not against this service. Core answers
    // with a path — `sanitizeReturnTo` is what keeps it one — and a bare path
    // in `Location` resolves against the origin that sent it, which once the
    // API is its own host is a 404 at the end of every sign-in.
    c.header('location', new URL(location, contentOrigin(c.req.url)).toString())
    // CSRF does not name this route as an exemption and must not have to: the
    // `state` parameter the authorization server echoes is its own anti-forgery
    // token, and a GET carries no ambient authority to borrow in the first
    // place.
    return c.body(null, 302)
  }
}

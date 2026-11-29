import { createRoute, z } from '@hono/zod-openapi'
import { completeOAuthCallback } from '@onandon/events-core/auth/callback'
import { buildClientMetadata } from '@onandon/events-core/auth/client-metadata'
import { oauthClientOrigin } from '@onandon/events-core/config'
import { contentOrigin } from './origin.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Both paths are pinned by `buildClientMetadata` in the document a PDS fetches, so they cannot move. The client
// identity is `OAUTH_CLIENT_ORIGIN`, not `APP_URL`; changing it in production signs every viewer out (DEPLOY.md).

export const clientMetadataRoute = createRoute({
  method: 'get',
  path: '/oauth/client-metadata.json',
  tags: ['auth'],
  security: PUBLIC,
  summary: 'The atproto OAuth client metadata document',
  responses: {
    200: {
      description: 'The client metadata, as the atproto OAuth spec defines it',
      // Unpinned: the shape is the atproto spec's, typed by `buildClientMetadata`.
      content: {
        'application/json': { schema: z.record(z.string(), z.unknown()) },
      },
    },
  },
})

export function clientMetadataHandler(
  readClientOrigin: typeof oauthClientOrigin = oauthClientOrigin,
): RouteHandler<typeof clientMetadataRoute, ApiEnv> {
  return (c) => c.json(buildClientMetadata(readClientOrigin()))
}

export const oauthCallbackRoute = createRoute({
  method: 'get',
  path: '/oauth/callback',
  tags: ['auth'],
  security: PUBLIC,
  summary:
    'Finish the sign-in an authorization server is redirecting back from',
  responses: {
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
    // Core never throws: every failure is already a redirect to /login.
    const { location, setCookie } = await complete(c.req.raw)
    if (setCookie !== undefined) c.header('set-cookie', setCookie)
    // A bare path in `Location` would resolve against this service rather than the front end.
    c.header('location', new URL(location, contentOrigin(c.req.url)).toString())
    return c.body(null, 302)
  }
}

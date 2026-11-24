import { cors } from 'hono/cors'
import { webOrigins } from '@onandon-events/core/config'
import type { MiddlewareHandler } from 'hono'
import type { ApiEnv } from '../types.ts'

export const ALLOWED_HEADERS = ['content-type', 'x-request-id']
export const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']

/**
 * CORS for the configured front ends, with credentials.
 *
 * The allowlist is read per request rather than closed over, so a deployment
 * that sets `WEB_ORIGINS` late — and every test — sees the current value.
 * `credentials: true` is what makes echoing the request's own origin the only
 * option: a wildcard is ignored by the browser once credentials are in play,
 * so an unlisted origin has to get no header at all.
 */
export function corsMiddleware(
  allowed: () => Array<string> = webOrigins,
): MiddlewareHandler<ApiEnv> {
  return cors({
    origin: (origin) => (allowed().includes(origin) ? origin : null),
    credentials: true,
    allowHeaders: ALLOWED_HEADERS,
    allowMethods: ALLOWED_METHODS,
    exposeHeaders: ['x-request-id'],
    maxAge: 600,
  })
}

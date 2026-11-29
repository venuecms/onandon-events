import { cors } from 'hono/cors'
import { webOrigins } from '@onandon/events-core/config'
import type { MiddlewareHandler } from 'hono'
import type { ApiEnv } from '../types.ts'

export const ALLOWED_HEADERS = ['content-type', 'x-request-id']
export const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']

/**
 * What a browser may read off the response. None of the rate-limit headers is
 * CORS-safelisted, `Retry-After` included, so in the split-origin arrangement
 * — which local dev is — a client would read `null` for every one of them and
 * the budget the OpenAPI document promises would be invisible.
 */
export const EXPOSED_HEADERS = [
  'x-request-id',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'retry-after',
]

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
    exposeHeaders: EXPOSED_HEADERS,
    maxAge: 600,
  })
}

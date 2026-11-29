import { cors } from 'hono/cors'
import { webOrigins } from '@onandon/events-core/config'
import type { MiddlewareHandler } from 'hono'
import type { ApiEnv } from '../types.ts'

export const ALLOWED_HEADERS = ['content-type', 'x-request-id']
export const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']

/**
 * The allowlist is read per request, so a late `WEB_ORIGINS` (and every test) sees the current value.
 * Browsers ignore a wildcard with credentials, so an unlisted origin gets no header at all.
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

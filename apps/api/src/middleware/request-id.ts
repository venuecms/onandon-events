import { createMiddleware } from 'hono/factory'
import type { ApiEnv } from '../types.ts'

export const REQUEST_ID_HEADER = 'x-request-id'

// Always minted, never taken from the request: a caller-chosen id in the log a 5xx is correlated by helps
// an attacker more than a cross-service trace helps us.
export const requestId = createMiddleware<ApiEnv>(async (c, next) => {
  const id = crypto.randomUUID()
  c.set('requestId', id)
  await next()
  // Not on a CDN-held response: every hit would report the one missed request's id as its own.
  if (!c.res.headers.has('cdn-cache-control')) {
    c.res.headers.set(REQUEST_ID_HEADER, id)
  }
})

import { createMiddleware } from 'hono/factory'
import type { ApiEnv } from '../types.ts'

export const REQUEST_ID_HEADER = 'x-request-id'

// Always minted here, never taken from the request. This service is public, so
// an inbound id is a value any caller chooses — and it reaches a log line that
// a 5xx is correlated by, where a forged or deliberately colliding one is
// worth more to an attacker than a trace is to us. A caller that wants to tie
// its own log to ours reads the id off the response instead, which is the
// direction that needs no trust.
export const requestId = createMiddleware<ApiEnv>(async (c, next) => {
  const id = crypto.randomUUID()
  c.set('requestId', id)
  await next()
  // Not onto a response the CDN will hold: the id belongs to the one request
  // that happened to miss, and every hit for the next two minutes would report
  // it as its own.
  if (!c.res.headers.has('cdn-cache-control')) {
    c.res.headers.set(REQUEST_ID_HEADER, id)
  }
})

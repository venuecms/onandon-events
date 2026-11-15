import { createMiddleware } from 'hono/factory'
import type { ApiEnv } from '../types.ts'

export const REQUEST_ID_HEADER = 'x-request-id'

// An inbound id is honoured so a trace survives the hop from the front end,
// but only in this shape: the value reaches a log line and a response header,
// and an unbounded one a client chose is how both get forged.
const PLAUSIBLE_ID = /^[\w.:-]{1,128}$/

export const requestId = createMiddleware<ApiEnv>(async (c, next) => {
  const inbound = c.req.header(REQUEST_ID_HEADER)
  const id =
    inbound && PLAUSIBLE_ID.test(inbound) ? inbound : crypto.randomUUID()
  c.set('requestId', id)
  await next()
  c.res.headers.set(REQUEST_ID_HEADER, id)
})

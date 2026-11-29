import { createMiddleware } from 'hono/factory'
import { serviceToken } from '@onandon/events-core/config'
import {
  addressValue,
  clientAddress,
} from '@onandon/events-core/http/client-address'
import { tokenEquals } from '@onandon/events-core/http/bearer-auth'
import type { ApiEnv } from '../types.ts'

// Attribution for the rate limiter only — never authorization. The token lets
// the front end's server forward the viewer's address. Not `Authorization`,
// which carries the cron bearer.

export const SERVICE_TOKEN_HEADER = 'x-service-token'

export const CLIENT_ADDRESS_HEADER = 'x-client-address'

let warnedAboutMissingToken = false
let warnedAboutWrongToken = false

export function serviceTokenMiddleware(
  configured: () => string | undefined = serviceToken,
) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    const expected = configured()
    if (expected === undefined && !warnedAboutMissingToken) {
      warnedAboutMissingToken = true
      console.warn(
        'SERVICE_TOKEN is unset: the front end’s renders are rate-limited as one caller',
      )
    }
    const presented = c.req.header(SERVICE_TOKEN_HEADER)
    const serviceHop =
      expected !== undefined &&
      presented !== undefined &&
      tokenEquals(presented, expected)

    // Once per process, so a probing caller cannot flood the log.
    if (!serviceHop && presented !== undefined && !warnedAboutWrongToken) {
      warnedAboutWrongToken = true
      console.warn(
        'a request presented a SERVICE_TOKEN that does not match this deployment’s',
      )
    }

    // `serviceHop` stays off `c.var` so nothing uses it as authorization. A
    // trusted hop never falls back to its own address, shared by every render.
    c.set(
      'clientAddress',
      serviceHop
        ? addressValue(c.req.header(CLIENT_ADDRESS_HEADER))
        : clientAddress(c.req.raw),
    )

    await next()
  })
}

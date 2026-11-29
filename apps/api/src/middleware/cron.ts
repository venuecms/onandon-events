import { createMiddleware } from 'hono/factory'
import { cronSecret } from '@onandon/events-core/config'
import { bearerAuthorized } from '@onandon/events-core/http/bearer-auth'
import { unauthorized } from '../errors.ts'
import type { ApiEnv } from '../types.ts'

let warnedAboutMissingSecret = false

/** An unset `CRON_SECRET` leaves the route open for dev, warning once per process since on a deployment it is a hole. */
export function requireCronSecret() {
  return createMiddleware<ApiEnv>(async (c, next) => {
    const secret = cronSecret()
    if (!secret) {
      if (!warnedAboutMissingSecret) {
        warnedAboutMissingSecret = true
        console.warn(
          'CRON_SECRET is unset: the ingest cron routes accept any caller',
        )
      }
      return next()
    }
    if (!bearerAuthorized(c.req.raw, secret)) {
      throw unauthorized('A valid cron bearer token is required')
    }
    return next()
  })
}

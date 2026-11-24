import { createMiddleware } from 'hono/factory'
import { cronSecret } from '@onandon/events-core/config'
import { bearerAuthorized } from '@onandon/events-core/http/bearer-auth'
import { unauthorized } from '../errors.ts'
import type { ApiEnv } from '../types.ts'

let warnedAboutMissingSecret = false

/**
 * The bearer check the ingest cron presents, for the routes VEN-1114 brings
 * over.
 *
 * An unset `CRON_SECRET` leaves the route open, which is what
 * `/api/cron/replay` does today and what lets a dev box trigger a replay by
 * hand. On a deployment it is a hole — the route drains the firehose for the
 * better part of a five-minute budget — so it says so once per process.
 */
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

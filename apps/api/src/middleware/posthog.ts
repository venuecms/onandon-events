import { createMiddleware } from 'hono/factory'
import { getPostHogServerClient } from '@onandon/events-core/analytics/server'
import type { ApiEnv } from '../types.ts'

export interface ExceptionSink {
  captureException: (error: unknown) => void
  flush: () => Promise<unknown>
}

// Flushed per capture because a serverless instance is frozen the moment the
// response is written, and a buffered event never leaves.
//
// The whole thing is swallowed, `captureException` included: reporting is not
// what the request is for, and a throw here would replace the real problem
// document with a generic 500 — or, on the catch path below, lose the original
// error before it could be rethrown.
async function report(sink: ExceptionSink | null, error: unknown) {
  if (!sink) return
  try {
    sink.captureException(error)
    await sink.flush()
  } catch (reportingError) {
    console.error('posthog capture failed', reportingError)
  }
}

/**
 * What `apps/web/src/start.ts` wired into the Start runtime: an exception
 * reaching the top of a request is reported, and still answered.
 *
 * Both halves are load-bearing. Hono's `compose` catches a handler's throw at
 * the handler's own level and turns it into `onError`'s response, so a
 * `try/catch` around `next()` here never fires for one — `c.error` is where
 * that exception is. The catch still matters for an app with no `onError`,
 * where the throw does unwind.
 */
export function posthogCapture(
  client: () => ExceptionSink | null = getPostHogServerClient,
) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    try {
      await next()
    } catch (error) {
      await report(client(), error)
      throw error
    }
    if (c.error) await report(client(), c.error)
  })
}

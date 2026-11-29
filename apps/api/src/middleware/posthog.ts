import { createMiddleware } from 'hono/factory'
import { getPostHogServerClient } from '@onandon/events-core/analytics/server'
import type { ApiEnv } from '../types.ts'

export interface ExceptionSink {
  captureException: (error: unknown) => void
  flush: () => Promise<unknown>
}

// Flushed per capture: a serverless instance freezes once the response is written. All of it is swallowed so
// a reporting failure cannot replace the real response or lose the error before it is rethrown.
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
 * Hono catches a handler's throw at its own level and hands it to `onError`, so the exception is read
 * from `c.error`; the catch covers an app with no `onError`.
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

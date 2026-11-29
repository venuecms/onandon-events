import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { getPostHogServerClient } from '@onandon/events-core/analytics/server'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const posthogErrorTracking = createMiddleware().server(async ({ next }) => {
  const posthog = getPostHogServerClient()

  try {
    return await next()
  } catch (error) {
    if (posthog) {
      posthog.captureException(error)
      await posthog.flush().catch(() => {})
    }
    throw error
  }
})

// No unsafe handlers exist today; this guards the first one added back.
export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: ({ handlerType, request }) =>
        handlerType === 'serverFn' || !SAFE_METHODS.has(request.method),
    }),
    posthogErrorTracking,
  ],
}))

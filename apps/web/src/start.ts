import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { getPostHogServerClient } from '@onandon/events-core/analytics/server'

/** Methods a CSRF check has nothing to say about. */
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

// The CSRF middleware fires on nothing today and is kept deliberately: this
// app has no server functions left — every write goes to the API, whose own
// check is `apps/api/src/middleware/csrf.ts` — and its four server route
// handlers are all GET. What it covers is the first unsafe handler added back
// here, which would otherwise arrive with no check at all and nothing saying
// so. `filter` is the framework's own shape test, not a list of paths, so it
// needs no upkeep to keep meaning that.
export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: ({ handlerType, request }) =>
        handlerType === 'serverFn' || !SAFE_METHODS.has(request.method),
    }),
    posthogErrorTracking,
  ],
}))

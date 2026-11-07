import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { getPostHogServerClient } from './lib/analytics/server'

const posthogErrorTracking = createMiddleware().server(
  async ({ next }) => {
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
  },
)

export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: ({ handlerType }) => handlerType === 'serverFn',
    }),
    posthogErrorTracking,
  ],
}))

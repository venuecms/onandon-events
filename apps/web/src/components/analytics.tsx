import { useEffect } from 'react'
import { startAnalytics } from '#/lib/analytics/client'

// Mounted in the document shell, which renders once per page load. In an effect because the SDK needs a
// `window` and its dynamic import must stay off the hydration path. PostHog tracks pushState navigations itself.
export function Analytics() {
  useEffect(() => {
    // Never rejects: a failed load is handled inside the client.
    void startAnalytics()
  }, [])

  return null
}

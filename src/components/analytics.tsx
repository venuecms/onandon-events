import { useEffect } from 'react'
import { startAnalytics } from '#/lib/analytics/client'

// Starts PostHog once, after hydration. Mounted in the root document's
// shell, which renders once per document and never again on a client
// navigation, so the effect runs exactly once per page load.
//
// In an effect rather than at module scope for two reasons: the SDK needs a
// `window` and this module is part of the server render, and starting it here
// keeps it off the hydration path — the dynamic import inside `startAnalytics`
// is requested only after React has committed (VEN-860).
//
// Renders nothing. PostHog captures pageviews itself by watching
// history.pushState, which is what TanStack Router navigates through, so
// there is no per-route work for this component to do.
export function Analytics() {
  useEffect(() => {
    // Deliberately not awaited and never rejects: a failed load is handled
    // inside the client and must not become an unhandled rejection.
    void startAnalytics()
  }, [])

  return null
}

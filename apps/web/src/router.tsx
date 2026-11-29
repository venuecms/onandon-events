import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { PageSkeleton } from './components/skeletons'
import { getContext } from './integrations/tanstack-query/root-provider'

export function getRouter() {
  const context = getContext()

  const router = createTanStackRouter({
    routeTree,
    context,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    // Without a pending component the router shows no pending UI at all, and
    // defaultPendingMs does nothing.
    defaultPendingComponent: PageSkeleton,
    // Short enough to feel immediate, long enough that a cached navigation never
    // paints a placeholder.
    defaultPendingMs: 120,
    // The router holds the navigation for this floor, so it is added latency.
    defaultPendingMinMs: 150,
  })

  setupRouterSsrQueryIntegration({ router, queryClient: context.queryClient })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}

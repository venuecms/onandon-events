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
    // The backstop for a route that declares no pendingComponent of its own
    // (src/lib/route-streaming.test.ts requires one, so this is for the gap
    // between adding a route and the test run that catches it). Also the
    // fallback on the root <Outlet />'s own suspense boundary, which is what
    // covers a route component's lazy chunk still downloading.
    //
    // It also stands in for the *root* match on a first document whose
    // session read hasn't resolved — where there is no frame on screen yet to
    // keep, so a page's shape is a better first flush than the blank body
    // that was there before. That read is one cookie plus one KV GET and
    // never re-runs (`shouldReload: false`), so it is the one navigation this
    // can appear on without the header above it.
    //
    // Having *a* component here is the whole of what makes a slow navigation
    // visible: renderPending returns null without one, so before VEN-996 the
    // router had no pending UI at all and defaultPendingMs below was
    // decorative — a click held the previous page on screen, unacknowledged,
    // for however long the loader took (0.5s–2.5s in production).
    defaultPendingComponent: PageSkeleton,
    // router-core's default is 1000ms, which is longer than most of these
    // navigations take: the skeleton would have appeared only on the very
    // worst ones and the rest would still have felt dead. 120ms is inside
    // the window where a response still reads as immediate, and long enough
    // that a navigation served from the query cache resolves without ever
    // painting a placeholder.
    defaultPendingMs: 120,
    // Once it is on screen it stays for at least this long, so a placeholder
    // shown at 120ms and replaced at 130ms is not a one-frame flash. Well
    // below router-core's 500ms default, because this is a floor the router
    // *holds the navigation* against: every value here is latency added to a
    // page that was otherwise ready. 150ms buys a visible frame and costs at
    // most 150ms, and the placeholders are shaped to the layout they replace
    // so the swap is a fill rather than a jump and needs no longer to settle.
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

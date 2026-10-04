import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'

import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'
import { MobileNav } from '../components/mobile-nav'
import { SiteHeader } from '../components/site-header'
import { getCurrentUser } from '../lib/auth/functions'

import appCss from '../styles.css?url'

import type { QueryClient } from '@tanstack/react-query'

interface MyRouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  // The signed-in user for the header. The session only changes through
  // login/logout, which invalidate the router explicitly — don't refetch
  // on every navigation. The catch matters: there is no root error
  // boundary, so a failed serverFn round trip (e.g. a network blip during
  // the post-logout invalidate) must degrade to signed-out, not unmount
  // the whole app.
  loader: () => getCurrentUser().catch(() => null),
  staleTime: Infinity,
  shouldReload: false,
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: 'atoll.events — events across the open social web',
      },
      {
        name: 'description',
        content:
          'Discover, search, and follow events published on the AT Protocol.',
      },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
    ],
  }),
  component: RootLayout,
  shellComponent: RootDocument,
})

function RootLayout() {
  const user = Route.useLoaderData()
  return (
    <>
      <SiteHeader user={user} />
      <main className="mx-auto w-full max-w-[1400px] px-4 py-8 sm:px-6">
        <Outlet />
      </main>
      <footer className="mx-auto w-full max-w-[1400px] border-t border-border/60 px-4 py-8 pb-24 text-sm text-muted-foreground sm:px-6 lg:pb-8">
        atoll.events aggregates public calendar events from the AT Protocol.
      </footer>
      <MobileNav />
    </>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {children}
        <TanStackDevtools
          config={{
            position: 'bottom-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
        <Scripts />
      </body>
    </html>
  )
}

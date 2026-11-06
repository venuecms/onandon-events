import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'

import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'
import { Analytics } from '../components/analytics'
import { MobileNav } from '../components/mobile-nav'
import { SiteHeader } from '../components/site-header'
import { getCurrentUser } from '../lib/auth/functions'
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_TAGLINE } from '../lib/brand'
import { PWA_LINKS, PWA_META } from '../lib/pwa/manifest'

import appCss from '../styles.css?url'

import type { QueryClient } from '@tanstack/react-query'
import { PAPER_INIT_SCRIPT } from '#/lib/theme/paper'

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
        title: `${BRAND_NAME} — ${BRAND_TAGLINE}`,
      },
      {
        name: 'description',
        content: BRAND_DESCRIPTION,
      },
      // Everything a home screen reads: the standalone hints, the label
      // under the icon, the status bar, the chrome tint (VEN-1016). iOS
      // reads no manifest for any of it.
      ...PWA_META,
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
      // The same Venue mark the header draws, served from public/ (VEN-1015).
      // The app had no icon at all before this, so a tab showed the browser's
      // default glyph under a title that now names a product.
      {
        rel: 'icon',
        type: 'image/svg+xml',
        href: '/favicon.svg',
      },
      // The manifest and the one icon link Safari reads (VEN-1016).
      ...PWA_LINKS,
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
      {/* `overflow-x-clip` is the backstop for the bottom tab bar (VEN-990).
          The bar is `fixed inset-x-0`, which resolves against the initial
          containing block — and a mobile engine grows that block to cover
          however wide the document can scroll, so one unbreakable string
          anywhere in here used to drag the bar past the screen edge and leave
          the page scrolling sideways. Text that can wrap is the real fix (see
          layout-overflow.test.ts); this keeps the next one that cannot from
          reaching the nav.

          On <main>, not on html/body: measured on a 390px viewport, an
          `overflow-x` on the root element does stop the sideways scroll but
          also kills the sticky header — it scrolled away to -600px instead of
          holding at 0. `clip` rather than `hidden` so this never becomes a
          scroll container of its own. */}
      <main className="mx-auto w-full max-w-[1400px] overflow-x-clip px-4 py-8 sm:px-6">
        <Outlet />
      </main>
      <footer className="mx-auto w-full max-w-[1400px] border-t border-border/60 px-4 py-8 pb-24 text-sm text-muted-foreground sm:px-6 lg:pb-8">
        <p>
          {BRAND_NAME} pulls together culture events via the decentralized AT
          Protocol.
        </p>
        <p>
          <a
            href="https://venuecms.com"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            Built, maintained, and funded by Venue
          </a>
        </p>
      </footer>
      <MobileNav signedIn={user !== null} />
    </>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    // The inline script marks <html> with the viewer's paper colour before React
    // hydrates, which is the one difference the server can't know about.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PAPER_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {children}
        {/* Renders nothing; starts cookieless PostHog after hydration
            (VEN-1003). In the shell rather than in RootLayout so it is
            mounted once per document and never remounted by a navigation. */}
        <Analytics />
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

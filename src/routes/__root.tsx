import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
import { useEffect } from 'react'

import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'
import { Analytics } from '../components/analytics'
import { MobileNav } from '../components/mobile-nav'
import { SiteHeader } from '../components/site-header'
import { SmashMode } from '../components/smash-mode'
import { captureException } from '../lib/analytics/client'
import { sessionQuery } from '../lib/auth/session-query'
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_TAGLINE } from '../lib/brand'
import { PWA_LINKS, PWA_META } from '../lib/pwa/manifest'
import { BOTTOM_NAV_CLEARANCE, VIEWPORT_CONTENT } from '../lib/safe-area'
import { cn } from '../lib/utils'

import appCss from '../styles.css?url'

import type { QueryClient } from '@tanstack/react-query'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { THEME_INIT_SCRIPT } from '#/lib/theme/theme'

interface MyRouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  // The session read, started into context so every child can reach the
  // viewer (VEN-1047 follow-up) — `/` restores the persisted location before
  // its loader runs, and the viewer-scoped loaders stopped chaining on the
  // parent match promise. Started and *not awaited*: a parent beforeLoad
  // completes before any child beforeLoad or loader runs, so awaiting here
  // would serialize this read in front of work that has no need of it —
  // /events' feed kickoff, and the restore redirects, which would pay for an
  // answer the 307 throws away. The routes that do need the viewer await the
  // promise in their own beforeLoads, which cost the same wait under the old
  // parent-match chaining anyway. Through the query cache (sessionQuery,
  // staleTime Infinity): beforeLoad re-runs per navigation but the read
  // happens once per document, and logout resets the entry by hand.
  beforeLoad: ({ context }) => ({
    userPromise: context.queryClient.ensureQueryData(sessionQuery()),
  }),
  // The header's copy, off the same read. The router awaits a returned
  // promise, and loaders run in parallel across matches — so the shell still
  // waits for the session it renders, without holding any other route's
  // loader.
  //
  // On the client this loader re-runs only on router.invalidate():
  // staleTime/shouldReload pin it past navigations and preloads, and
  // hydration reuses the dehydrated result. An invalidate is the app's one
  // recovery path for a session that died out-of-band (the KV entry's TTL,
  // a sign-out in another tab) — the error boundaries' "Try again" buttons
  // all go through it, and the old loader re-read the session on every one —
  // so a client re-run reads past sessionQuery's never-stale window instead
  // of serving a dead session frozen forever. After logout's reset the entry
  // is empty and this is simply the re-read that answers signed-out.
  //
  // The children's beforeLoads consumed the cached promise before this read
  // lands, so the pass that discovers a dead session still ran its loaders
  // against the old viewer — the next invalidate (or navigation off the
  // repaired entry) renders consistently. Converging over two passes is the
  // accepted cost of never blocking child loaders on a session re-read.
  loader: ({ context }) => {
    if (typeof document === 'undefined') return context.userPromise
    return context.queryClient.fetchQuery({ ...sessionQuery(), staleTime: 0 })
  },
  errorComponent: RootError,
  staleTime: Infinity,
  shouldReload: false,
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      // `viewport-fit=cover` lives in the constant with the paddings it
      // obliges (VEN-1079): without it Safari ends the viewport above the
      // home-indicator strip, so the bottom tab bar came to rest on a band
      // of paper instead of on the bottom of the phone.
      {
        name: 'viewport',
        content: VIEWPORT_CONTENT,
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

function RootError({ error, reset }: ErrorComponentProps) {
  useEffect(() => {
    // TanStack owns route/render errors before the browser's global handlers
    // can see them, so report them once from the framework boundary.
    captureException(error)
  }, [error])

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="mt-3 text-muted-foreground">
        This page could not be loaded. Please try again.
      </p>
      <button
        type="button"
        className="mt-6 rounded-md bg-primary px-4 py-2 text-primary-foreground"
        onClick={reset}
      >
        Try again
      </button>
    </main>
  )
}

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
      {/* The last block on the page, so it is what the fixed tab bar would
          otherwise cover: BOTTOM_NAV_CLEARANCE is the bar's height plus the
          home-indicator inset the bar now pads itself by (VEN-1079). */}
      <footer
        className={cn(
          'mx-auto w-full max-w-[1400px] border-t border-border/60 px-4 py-8 text-sm text-muted-foreground sm:px-6',
          BOTTOM_NAV_CLEARANCE,
        )}
      >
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
            Built, maintained, and supported by Venue
          </a>
        </p>
      </footer>
      <MobileNav signedIn={user !== null} />
    </>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    // The inline script marks <html> with the viewer's theme before React
    // hydrates, which is the one difference the server can't know about.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {children}
        {/* Renders nothing; starts cookieless PostHog after hydration
            (VEN-1003). In the shell rather than in RootLayout so it is
            mounted once per document and never remounted by a navigation. */}
        <Analytics />
        {/* Renders nothing until someone turns it on from the account menu
            (VEN-1067). In the shell for the same reason Analytics is: it
            holds a canvas of the page, and a navigation remounting it would
            take the page apart again. */}
        <SmashMode />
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

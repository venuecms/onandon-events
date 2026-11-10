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
import { LanguagePicker } from '../components/language-picker'
import { MobileNav } from '../components/mobile-nav'
import { SiteHeader } from '../components/site-header'
import { SmashMode } from '../components/smash-mode'
import { captureException } from '../lib/analytics/client'
import { sessionQuery } from '../lib/auth/session-query'
import { BRAND_NAME } from '../lib/brand'
import { PWA_LINKS, PWA_META } from '../lib/pwa/manifest'
import { BOTTOM_NAV_CLEARANCE, VIEWPORT_CONTENT } from '../lib/safe-area'
import { cn } from '../lib/utils'

import appCss from '../styles.css?url'

import type { QueryClient } from '@tanstack/react-query'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { THEME_INIT_SCRIPT } from '#/lib/theme/theme'
import { localeQuery } from '#/lib/i18n/queries'
import {
  LocaleProvider,
  useResolvedLocale,
  useTranslate,
} from '#/lib/i18n/context'
import { translatorFor } from '#/lib/i18n/translate'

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
  //
  // The viewer's language is primed here too (VEN-1096), and *not returned*:
  // router-ssr-query dehydrates every query a loader resolved into the
  // streamed document, so the one read of the request headers on the server is
  // the only one anybody pays for — the client reads the dehydrated entry and
  // never makes the RPC. The shell reads it off that entry and puts it on the
  // context every translated component reads, which is also how `<html lang>`
  // gets it — somewhere no loader data goes.
  //
  // Started before the session read and awaited after it, so the two overlap:
  // this one is a header parse with no I/O behind it, and the point of the
  // ordering is that it cannot add its latency to a document that is already
  // waiting on the session.
  loader: async ({ context }) => {
    const locale = context.queryClient.ensureQueryData(localeQuery())
    const user =
      typeof document === 'undefined'
        ? context.userPromise
        : context.queryClient.fetchQuery({ ...sessionQuery(), staleTime: 0 })
    await locale
    return user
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
      // The title and the description are NOT here (VEN-1096). `head` is a
      // route option with no access to the query cache, so it cannot see the
      // locale the loader primed — a title built here is English in every
      // language, which is the tab and the search snippet for a page whose
      // body is Swedish. The shell renders both instead, where `locale` is in
      // hand; React hoists a `<title>`/`<meta>` rendered there into <head>,
      // and HeadContent no longer emits a competing pair.
      //
      // The PWA manifest keeps the English constants on purpose: it is a
      // static artifact at a URL with no locale in it, like the RSS feed.
      //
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
  // Off the locale context, which defaults to English — this boundary has to
  // be able to render when the loader that primes the locale is the very thing
  // that failed.
  const t = useTranslate()
  useEffect(() => {
    // TanStack owns route/render errors before the browser's global handlers
    // can see them, so report them once from the framework boundary.
    captureException(error)
  }, [error])

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
      <h1 className="text-2xl font-semibold">{t('error.title')}</h1>
      <p className="mt-3 text-muted-foreground">{t('error.body')}</p>
      <button
        type="button"
        className="mt-6 rounded-md bg-primary px-4 py-2 text-primary-foreground"
        onClick={reset}
      >
        {t('common.tryAgain')}
      </button>
    </main>
  )
}

function RootLayout() {
  const user = Route.useLoaderData()
  const t = useTranslate()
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
        {/* First in the footer, ahead of the prose: for a viewer who cannot
            read the page it is the most useful thing on it. */}
        <LanguagePicker />
        <p className="mt-4">{t('footer.tagline', { brand: BRAND_NAME })}</p>
        <p>
          <a
            href="https://venuecms.com"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {t('footer.builtBy')}
          </a>
        </p>
      </footer>
      <MobileNav />
    </>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  // `lang` has to be the language the prose below actually is, or a screen
  // reader announces Swedish copy with English phonetics and a crawler indexes
  // the page as English (VEN-1096). The locale is resolved on the server from
  // the viewer's cookie or Accept-Language and dehydrated into this document,
  // so this is the same value the body is rendered with and hydration agrees.
  //
  // Read from the query entry here and handed down as a context value, so no
  // other component needs a QueryClientProvider just to render a string (see
  // lib/i18n/context.tsx). Reachable here because router-ssr-query installs
  // that provider as the router's `Wrap`, which is outside the shell.
  const locale = useResolvedLocale()
  // The shell is outside LocaleProvider (it renders it), so it builds its own
  // translator from the locale it just resolved.
  const t = translatorFor(locale)
  return (
    // The inline script marks <html> with the viewer's theme before React
    // hydrates, which is the one difference the server can't know about.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
        {/* The one part of <head> that is copy, so the one part the route's
            own `head` option cannot build — see the note there. The brand
            name is interpolated rather than translated: it is a product. */}
        <title>{`${BRAND_NAME} — ${t('meta.tagline')}`}</title>
        <meta name="description" content={t('meta.description')} />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {/* The provider wraps everything that renders copy, which since
            VEN-1096 includes SmashMode's overlay — its "Stop smashing"
            button sat outside and rendered in English beside a translated
            menu row. Analytics and the devtools draw no copy of their own,
            but there is no reason to leave them out and a real cost to
            anything that lands here later being outside it by default. */}
        <LocaleProvider locale={locale}>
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
        </LocaleProvider>
        <Scripts />
      </body>
    </html>
  )
}

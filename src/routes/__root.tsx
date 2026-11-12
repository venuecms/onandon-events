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
  // The session read, started into context so every child can reach the viewer.
  // Started and *not awaited*: a parent beforeLoad completes before any child's, so
  // awaiting here would serialize it in front of work with no need of it. The
  // routes that need the viewer await the promise in their own beforeLoads.
  // Through the query cache (staleTime Infinity): beforeLoad re-runs per navigation
  // but the read happens once per document, and logout resets the entry by hand.
  beforeLoad: ({ context }) => ({
    userPromise: context.queryClient.ensureQueryData(sessionQuery()),
  }),
  // The header's copy, off the same read. The router awaits a returned promise and
  // loaders run in parallel across matches, so the shell waits for the session it
  // renders without holding any other route's loader.
  // On the client this loader re-runs only on router.invalidate(), which is the
  // app's one recovery path for a session that died out-of-band — so a client
  // re-run reads past sessionQuery's never-stale window instead of serving a dead
  // session forever.
  // The children's beforeLoads consumed the cached promise before this read lands,
  // so the pass that discovers a dead session still ran its loaders against the old
  // viewer. Converging over two passes is the cost of never blocking them.
  // The viewer's language is primed here and *not returned*: router-ssr-query
  // dehydrates it into the streamed document, and the shell reads it off that entry
  // onto the context — which is also how `<html lang>` gets it.
  // Started before the session read and awaited after, so a header parse with no
  // I/O behind it cannot add latency to a document already waiting.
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
      // `viewport-fit=cover` lives in the constant with the paddings it obliges:
      // without it Safari ends the viewport above the home-indicator strip, so the
      // bottom tab bar came to rest on a band of paper.
      {
        name: 'viewport',
        content: VIEWPORT_CONTENT,
      },
      // The title and description are NOT here: `head` is a route option with no access
      // to the query cache, so it cannot see the locale the loader primed. The shell
      // renders both and React hoists them into <head>.
      // Everything a home screen reads: the standalone hints, the label under the icon,
      // the status bar, the chrome tint. iOS reads no manifest for any of it.
      ...PWA_META,
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
      // The same Venue mark the header draws, served from public/.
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
  // Off the locale context, which defaults to English: this boundary has to render
  // when the loader that primes the locale is what failed.
  const t = useTranslate()
  useEffect(() => {
    // TanStack owns route/render errors before the browser's global handlers see
    // them, so report them once from the framework boundary.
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
      {/* `overflow-x-clip` is the backstop for the bottom tab bar, which is
          `fixed inset-x-0` and so resolves against an initial containing block
          a mobile engine grows to cover the whole scrollable document. Text
          that can wrap is the real fix (layout-overflow.test.ts). On <main>,
          not html/body: measured at 390px, an `overflow-x` on the root element
          stops the sideways scroll but kills the sticky header. `clip` rather
          than `hidden`, so this never becomes a scroll container of its own. */}
      <main className="mx-auto w-full max-w-[1400px] overflow-x-clip px-4 py-8 sm:px-6">
        <Outlet />
      </main>
      {/* The last block on the page, so it is what the fixed tab bar would
          otherwise cover: BOTTOM_NAV_CLEARANCE is the bar's height plus the
          home-indicator inset it pads itself by. */}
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
  // `lang` has to be the language the prose below actually is, or a screen reader
  // announces Swedish copy with English phonetics. Read from the query entry and
  // handed down as a context value, so no other component needs a provider.
  const locale = useResolvedLocale()
  // The shell renders LocaleProvider, so it is outside it and builds its own
  // translator.
  const t = translatorFor(locale)
  return (
    // The inline script marks <html> with the viewer's theme before React hydrates,
    // which is the one difference the server can't know about.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
        {/* The one part of <head> that is copy. The brand name is interpolated,
                   not translated: it is a product. */}
        <title>{`${BRAND_NAME} — ${t('meta.tagline')}`}</title>
        <meta name="description" content={t('meta.description')} />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {/* Wraps everything, so anything added here later is inside it by default
                   — SmashMode's overlay sat outside and stayed English. */}
        <LocaleProvider locale={locale}>
          {children}
          {/* Renders nothing; starts cookieless PostHog after hydration. In
              the shell rather than RootLayout so it is mounted once per
              document and never remounted by a navigation. */}
          <Analytics />
          {/* Renders nothing until someone turns it on from the account menu.
              In the shell for the same reason Analytics is: it holds a canvas
              of the page, and a remount would take the page apart again. */}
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

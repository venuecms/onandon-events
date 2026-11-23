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
import { ComposeProvider } from '../components/compose-provider'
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
import { DEFAULT_LOCALE } from '#/lib/i18n/locales'
import { shareCardTags, siteShareCard } from '#/lib/share-card'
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
  // Started and *not awaited*: a parent beforeLoad completes before any
  // child's, so awaiting here would serialize it in front of work with no need
  // of it. The routes that need the viewer await the promise in their own
  // beforeLoads. Through the query cache (staleTime Infinity): beforeLoad
  // re-runs per navigation but the read happens once per document, and logout
  // resets the entry by hand.
  beforeLoad: ({ context }) => ({
    userPromise: context.queryClient.ensureQueryData(sessionQuery()),
  }),
  // The header's copy and the viewer's language, off the same reads. The
  // language is primed and *not returned*: router-ssr-query dehydrates it into
  // the streamed document, and the shell reads it onto the context — how `<html
  // lang>` gets it.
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
  head: ({ match }) => {
    // The locale the loader above primed: the match carries the router
    // context, so the query cache is one read away. A plain read and not a
    // subscription — `head` is resolved per load, so a language picked from
    // the footer relays the page immediately but leaves the title and
    // description below in the old one until the next navigation. A miss
    // degrades to English rather than to a document with no title.
    const locale =
      match.context.queryClient.getQueryData(localeQuery().queryKey) ??
      DEFAULT_LOCALE
    return {
      meta: [
        {
          charSet: 'utf-8',
        },
        // `viewport-fit=cover` lives in the constant with the paddings it
        // obliges: without it Safari ends the viewport above the
        // home-indicator strip, so the bottom tab bar came to rest on a band
        // of paper.
        {
          name: 'viewport',
          content: VIEWPORT_CONTENT,
        },
        // Everything a home screen reads: the standalone hints, the label
        // under the icon, the status bar, the chrome tint. iOS reads no
        // manifest for any of it.
        ...PWA_META,
        // The document's title, description and share card, which are the
        // same few strings. The card every page starts from: one with
        // something of its own to say replaces the tags it names and inherits
        // the rest (lib/share-card.ts).
        ...shareCardTags(siteShareCard(translatorFor(locale))),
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
    }
  },
  component: RootLayout,
  shellComponent: RootDocument,
})

function RootError({ error, reset }: ErrorComponentProps) {
  // Off the locale context, which defaults to English: this boundary has to
  // render when the loader that primes the locale is what failed.
  const t = useTranslate()
  useEffect(() => {
    // TanStack owns route/render errors before the browser's global handlers
    // see them, so report them once from the framework boundary.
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
  // One compose dialog for both plus buttons: the header's row above lg and the
  // bottom bar's cell below it, which are never both reachable but are both
  // mounted, and a draft has to survive the width changing under it.
  return (
    <ComposeProvider>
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
      <MobileNav signedIn={user !== null} />
    </ComposeProvider>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  // `lang` has to be the language the prose below actually is, or a screen
  // reader announces Swedish copy with English phonetics. Read from the query
  // entry and handed down as a context value, so no other component needs a
  // provider.
  const locale = useResolvedLocale()
  return (
    // The inline script marks <html> with the viewer's theme before React
    // hydrates, which is the one difference the server can't know about.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {/* Wraps everything, so anything added here later is inside it by
            default — SmashMode's overlay sat outside and stayed English. */}
        <LocaleProvider locale={locale}>
          {children}
          {/* Renders nothing; starts cookieless PostHog after hydration. In the
              shell rather than RootLayout so it is mounted once per document
              and never remounted by a navigation. */}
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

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
import { siteOrigin } from '#/lib/site-origin'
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
  // Started, not awaited: a parent beforeLoad runs before every child's, so
  // awaiting here would serialize them. Routes that need the viewer await it.
  beforeLoad: ({ context }) => ({
    userPromise: context.queryClient.ensureQueryData(sessionQuery()),
  }),
  // The language is primed, not returned: router-ssr-query streams it into the
  // document, where the shell reads it for `<html lang>`.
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
    // A plain read, not a subscription: `head` resolves per load, so a language
    // change updates the title on the next navigation.
    const locale =
      match.context.queryClient.getQueryData(localeQuery().queryKey) ??
      DEFAULT_LOCALE
    return {
      meta: [
        {
          charSet: 'utf-8',
        },
        {
          name: 'viewport',
          content: VIEWPORT_CONTENT,
        },
        ...PWA_META,
        ...shareCardTags(siteShareCard(translatorFor(locale), siteOrigin())),
      ],
      links: [
        {
          rel: 'stylesheet',
          href: appCss,
        },
        {
          rel: 'icon',
          type: 'image/png',
          href: '/favicon.png',
        },
        ...PWA_LINKS,
      ],
    }
  },
  component: RootLayout,
  shellComponent: RootDocument,
})

function RootError({ error, reset }: ErrorComponentProps) {
  const t = useTranslate()
  useEffect(() => {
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
  // One compose dialog for both plus buttons, so a draft survives a resize.
  return (
    <ComposeProvider>
      <SiteHeader user={user} />
      {/* Backstop for the fixed tab bar's overflow. On <main> because on
          html/body it breaks the sticky header; `clip` so it never scrolls. */}
      <main className="mx-auto w-full max-w-[1400px] overflow-x-clip px-4 py-8 sm:px-6">
        <Outlet />
      </main>
      <footer
        className={cn(
          'mx-auto w-full max-w-[1400px] border-t border-border/60 px-4 py-8 text-sm text-muted-foreground sm:px-6',
          BOTTOM_NAV_CLEARANCE,
        )}
      >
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
  const locale = useResolvedLocale()
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        {/* Wraps everything, so later additions are translated by default. */}
        <LocaleProvider locale={locale}>
          {children}
          {/* In the shell so it mounts once per document. */}
          <Analytics />
          {/* In the shell too: a remount would lose its canvas of the page. */}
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

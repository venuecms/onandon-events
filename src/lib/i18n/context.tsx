// How a component asks for copy.
//
// A plain React context holding the locale, deliberately *not* a `useQuery`
// against the locale entry. Reading the query here would make every translated
// component — which is now almost every component — require a
// QueryClientProvider above it merely to render a string. That is a real cost:
// the page skeletons are asserted by rendering them with `react-dom/server`
// and nothing else (see skeletons.test.tsx), and several component suites
// stand their subject up on its own on purpose. Translation is not a data
// dependency and should not drag one in.
//
// So the query is read in exactly one place — the root shell, which always has
// the provider because router-ssr-query installs it as the router's `Wrap` —
// and handed down as a value. The default is English, which is what makes a
// component rendered outside the provider render in English rather than crash.
//
// The locale still *lives* in the query cache rather than in state here: that
// is what the SSR integration dehydrates into the document, so the server's
// answer survives into hydration without a second channel, and it is what the
// picker writes to (see `setViewerLocale`).

import { createContext, useContext, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DEFAULT_LOCALE } from './locales'
import { localeQuery } from './queries'
import { translatorFor } from './translate'
import type { ReactNode } from 'react'
import type { Locale } from './locales'
import type { Translator } from './translate'

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE)

/**
 * The locale off the query entry the root loader primed.
 *
 * For the shell alone, which needs it both for `<html lang>` and to supply the
 * context below. Everything else reads `useLocale`.
 */
export function useResolvedLocale(): Locale {
  return useQuery(localeQuery()).data ?? DEFAULT_LOCALE
}

export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale
  children: ReactNode
}) {
  return (
    <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
  )
}

/** The locale the page is being rendered in. */
export function useLocale(): Locale {
  return useContext(LocaleContext)
}

/**
 * The translator for the current locale.
 *
 * Memoized on the locale so the returned function is referentially stable
 * across re-renders — it is passed to memoized children and used in dependency
 * arrays, where a fresh identity per render would defeat both.
 */
export function useTranslate(): Translator {
  const locale = useLocale()
  return useMemo(() => translatorFor(locale), [locale])
}

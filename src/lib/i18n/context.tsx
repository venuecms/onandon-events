// How a component asks for copy.
//
// A plain React context, deliberately not a `useQuery` against the locale
// entry: reading the query here would make every translated component require
// a QueryClientProvider merely to render a string, and skeletons.test.tsx
// renders with `react-dom/server` and nothing else. Translation is not a data
// dependency.
//
// So the query is read in one place — the root shell, which always has the
// provider — and handed down as a value. The English default is what makes a
// component rendered outside the provider render rather than crash.
//
// The locale still lives in the query cache, which is what the SSR integration
// dehydrates into the document and what the picker writes to.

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
 * Memoized on the locale: it is passed to memoized children and used in
 * dependency arrays, where a fresh identity per render would defeat both.
 */
export function useTranslate(): Translator {
  const locale = useLocale()
  return useMemo(() => translatorFor(locale), [locale])
}

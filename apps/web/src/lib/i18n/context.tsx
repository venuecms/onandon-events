// A plain context, not a `useQuery`: translation must not require a
// QueryClientProvider. Outside the provider it falls back to English.

import { createContext, useContext, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DEFAULT_LOCALE } from './locales'
import { localeQuery } from './queries'
import { translatorFor } from './translate'
import type { ReactNode } from 'react'
import type { Locale } from './locales'
import type { Translator } from './translate'

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE)

/** For the root shell alone; everything else reads `useLocale`. */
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

export function useLocale(): Locale {
  return useContext(LocaleContext)
}

/** Memoized on the locale, so memoized children and dependency arrays see a stable identity. */
export function useTranslate(): Translator {
  const locale = useLocale()
  return useMemo(() => translatorFor(locale), [locale])
}

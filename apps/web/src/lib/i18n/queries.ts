// staleTime/gcTime Infinity: only the picker changes the locale, and it writes
// straight into this entry.

import { queryOptions } from '@tanstack/react-query'
import { getViewerLocale } from './api'
import { DEFAULT_LOCALE, isLocale } from './locales'
import { localeCookie } from './detect'
import type { QueryClient } from '@tanstack/react-query'
import type { Locale } from './locales'

const LOCALE_QUERY_KEY = ['locale'] as const

export function localeQuery() {
  return queryOptions({
    queryKey: LOCALE_QUERY_KEY,
    queryFn: ({ signal }): Promise<Locale> =>
      // A failed request degrades to English rather than rejecting the root loader.
      getViewerLocale({ signal })
        .then((locale) => (isLocale(locale) ? locale : DEFAULT_LOCALE))
        .catch(() => DEFAULT_LOCALE),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

/**
 * Writes the cookie (for the next server render) and the query entry (for this
 * page); either alone loses the pick somewhere.
 */
export function setViewerLocale(
  queryClient: QueryClient,
  locale: Locale,
): void {
  if (typeof document !== 'undefined') {
    // A Secure cookie is dropped on http://localhost.
    document.cookie = localeCookie(locale, {
      secure: window.location.protocol === 'https:',
    })
  }
  queryClient.setQueryData(LOCALE_QUERY_KEY, locale)
}

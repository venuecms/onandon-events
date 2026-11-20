// The locale as a query, on the same reasoning as `sessionQuery`: the root
// loader resolves it once per document, router-ssr-query dehydrates it into the
// streamed HTML, and the client reuses that instead of re-asking.
//
// staleTime/gcTime Infinity because the only thing that changes the viewer's
// language is the picker, which writes straight into this entry. There is
// nothing for a revalidation to discover.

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
      // The API's own read cannot fail, but the request to it can, and the
      // whole app renders behind this — so a blip degrades to English rather
      // than rejecting the root loader.
      getViewerLocale({ signal })
        .then((locale) => (isLocale(locale) ? locale : DEFAULT_LOCALE))
        .catch(() => DEFAULT_LOCALE),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

/**
 * Apply a language the viewer just picked.
 *
 * Writes the cookie so the next document is rendered in it server-side, then
 * the query entry so this page re-renders at once. Both halves matter: the
 * cookie alone leaves the current page in the old language until a reload, the
 * cache write alone loses the pick on the next navigation.
 *
 * No `router.invalidate()` and no reload: every translated string reads the
 * locale through `useLocale`, and loader data is locale-free by design.
 */
export function setViewerLocale(
  queryClient: QueryClient,
  locale: Locale,
): void {
  if (typeof document !== 'undefined') {
    // `secure` off for http://localhost, where a Secure cookie is dropped and
    // the pick would appear not to stick at all in local development.
    document.cookie = localeCookie(locale, {
      secure: window.location.protocol === 'https:',
    })
  }
  queryClient.setQueryData(LOCALE_QUERY_KEY, locale)
}

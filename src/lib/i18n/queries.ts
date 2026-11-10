// The locale as a query, on the same reasoning as `sessionQuery`: the root
// loader resolves it once per document, router-ssr-query dehydrates it into the
// streamed HTML, and the client reuses that instead of re-asking.
//
// staleTime/gcTime Infinity because the viewer's language cannot change
// out-of-band — the only thing that changes it is the picker, which writes the
// answer straight into this entry (`setViewerLocale`). So there is nothing for
// a revalidation to discover, and an idle tab must not drop the entry and
// re-fetch the whole thing to learn what language it is already rendering.

import { queryOptions } from '@tanstack/react-query'
import { getViewerLocale } from './functions'
import { DEFAULT_LOCALE, isLocale } from './locales'
import { localeCookie } from './detect'
import type { QueryClient } from '@tanstack/react-query'
import type { Locale } from './locales'

const LOCALE_QUERY_KEY = ['locale'] as const

export function localeQuery() {
  return queryOptions({
    queryKey: LOCALE_QUERY_KEY,
    queryFn: (): Promise<Locale> =>
      // The header read cannot fail, but the RPC transport around it can, and
      // the whole app renders behind this — so a network blip degrades to
      // English rather than rejecting the root loader.
      getViewerLocale()
        .then((locale) => (isLocale(locale) ? locale : DEFAULT_LOCALE))
        .catch(() => DEFAULT_LOCALE),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

/**
 * Apply a language the viewer just picked.
 *
 * Writes the cookie so the *next* document is rendered in it server-side, then
 * puts it straight into the query entry so *this* page re-renders at once.
 * Both halves matter: the cookie alone would leave the current page in the old
 * language until a reload, and the cache write alone would lose the pick on
 * the next navigation that starts a new document.
 *
 * No `router.invalidate()` and no reload: every translated string reads the
 * locale through `useLocale`, so a React re-render is the whole of what
 * changing language requires. Loader data is locale-free by design — the
 * publicly cached reads return data, never copy.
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

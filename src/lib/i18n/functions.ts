import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { resolveLocale } from './detect'
import type { Locale } from './locales'

/**
 * The locale for this request, read off its headers (VEN-1096).
 *
 * A server function rather than a direct header read, because the page needs
 * the answer in two places that cannot both reach a request: during SSR, where
 * this runs in-process against the document request, and during client
 * navigation, where there is no request to read. The caller primes it into the
 * query cache in the root loader (see `localeQuery`), which dehydrates the
 * answer into the document — so the client never actually pays for the RPC
 * this could otherwise be.
 *
 * Deliberately *not* wrapped in `cachePublicly()`. This varies by viewer, and
 * a publicly cached response would hand one viewer's language to everybody
 * behind the same edge node. For the same reason, nothing that reaches a
 * publicly cached server fn may translate its own output — the copy that used
 * to be in the Redis-cached onboarding payload is now keyed by pack slug and
 * translated in the component (see `pack.*` in messages/en.ts).
 */
export const getViewerLocale = createServerFn({ method: 'GET' }).handler(
  (): Locale => {
    const headers = getRequest().headers
    return resolveLocale({
      cookie: headers.get('cookie'),
      acceptLanguage: headers.get('accept-language'),
    })
  },
)

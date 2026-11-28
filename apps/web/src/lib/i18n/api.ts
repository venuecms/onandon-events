import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'

/**
 * The locale for this request, as the API read it off the request's own
 * headers — the cookie first, then Accept-Language.
 *
 * Asked over HTTP rather than read here because client navigation has no
 * request to read: the root loader primes the answer into the query cache,
 * which dehydrates it into the document. A render forwards the viewer's
 * `accept-language` to the API for exactly this call (see lib/api/ssr.ts).
 *
 * The answer is a plain string. Which languages exist is this app's catalog to
 * say, and localeQuery narrows it.
 */
export function getViewerLocale(options?: RequestOptions): Promise<string> {
  return api()
    .auth.locale(options)
    .then(({ locale }) => locale)
}

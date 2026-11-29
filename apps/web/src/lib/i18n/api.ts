import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'

/**
 * Asked over HTTP because client navigation has no request to read; the root
 * loader primes it into the query cache.
 */
export function getViewerLocale(options?: RequestOptions): Promise<string> {
  return api()
    .auth.locale(options)
    .then(({ locale }) => locale)
}

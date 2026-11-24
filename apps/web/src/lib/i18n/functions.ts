import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { localeFromRequest } from '@onandon-events/core/i18n/detect'
import type { Locale } from './locales'

/**
 * The locale for this request, read off its headers.
 *
 * A server function rather than a direct header read, because client
 * navigation has no request to read. The root loader primes it into the query
 * cache, which dehydrates the answer into the document.
 *
 * Deliberately *not* `cachePublicly()`: this varies by viewer, and a public
 * cache entry would hand one viewer's language to everyone behind the same
 * edge node. For the same reason nothing behind a publicly cached server fn
 * may translate its own output.
 */
export const getViewerLocale = createServerFn({ method: 'GET' }).handler(
  (): Locale => localeFromRequest(getRequest()),
)

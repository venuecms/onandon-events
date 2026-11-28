import {
  MEDIA_PROXY_PREFIX,
  proxiedMediaHref,
} from '@onandon/events-core/media/url'
import { publicApiBaseUrl } from '#/lib/api/base-url'

// The rewrite itself lives in packages/core, because the proxy that serves
// what these hrefs point at reads the same path from the other side.

export * from '@onandon/events-core/media/url'

/**
 * The href an `<img src>` should use for a record's media URL.
 *
 * `proxiedMediaHref` turns a venuecms media URL into the proxy's path; the
 * proxy is the API's now, so the path is addressed there. With the API proxied
 * under this app's own hostname that is the same relative path as before, and
 * with a separate API origin it becomes absolute — a plain `<img>` needs no
 * CORS, and the proxy is what drops the upstream's
 * `cross-origin-resource-policy` that made the direct load fail in the first
 * place.
 */
export function mediaHref(href: string): string {
  const proxied = proxiedMediaHref(href)
  if (!proxied.startsWith(MEDIA_PROXY_PREFIX)) return proxied
  return `${publicApiBaseUrl()}${proxied}`
}

import {
  MEDIA_PROXY_PREFIX,
  proxiedMediaHref,
} from '@onandon/events-core/media/url'
import { publicApiBaseUrl } from '#/lib/api/base-url'

export * from '@onandon/events-core/media/url'

/**
 * Prefixed with the API origin when it is separate: a plain `<img>` needs no
 * CORS, and the proxy drops the upstream's `cross-origin-resource-policy`.
 */
export function mediaHref(href: string): string {
  const proxied = proxiedMediaHref(href)
  if (!proxied.startsWith(MEDIA_PROXY_PREFIX)) return proxied
  return `${publicApiBaseUrl()}${proxied}`
}

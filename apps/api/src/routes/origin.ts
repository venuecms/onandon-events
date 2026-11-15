import { webAppOrigin } from '@atoll/core/config'

/**
 * The origin a generated document's links point at.
 *
 * In apps/web this was the request's own origin, and it was right by accident:
 * one deployment served both the feed and the page it linked to. Here they can
 * be different hosts, and `APP_URL` is this service's — so the front end is
 * named separately (`WEB_ORIGINS`), and only the feed's own self-URL stays
 * request-derived, because that one has to say where the document actually is.
 *
 * With neither configured this falls back to the request, which is the
 * single-origin case apps/web is still in.
 */
export function contentOrigin(requestUrl: string): string {
  return webAppOrigin() ?? new URL(requestUrl).origin
}

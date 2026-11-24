import { appUrl, webAppOrigin } from '@onandon-events/core/config'

let warnedAboutOwnOrigin = false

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
  const origin = webAppOrigin()
  // `WEB_ORIGINS` unset leaves `webAppOrigin()` falling back to this service's
  // own origin, which in this app is never the answer: it puts `api.…/events/…`
  // in every subscriber's reader, where it is kept rather than re-fetched, and
  // lands a finished sign-in on a 404. Loud, because the links are already
  // written by the time anyone notices.
  //
  // Both sides are parsed to an origin before comparing. `webOrigins()`
  // normalizes and `appUrl()` does not, so comparing the strings would miss a
  // trailing slash — and an alarm that depends on how a variable was spelled
  // is one that is not there.
  const configured = appUrl()
  const own =
    configured === undefined ? undefined : URL.parse(configured)?.origin
  if (origin !== undefined && origin === own && !warnedAboutOwnOrigin) {
    warnedAboutOwnOrigin = true
    console.error(
      `WEB_ORIGINS does not name the front end, so generated links point at this service (${origin})`,
    )
  }
  return origin ?? new URL(requestUrl).origin
}

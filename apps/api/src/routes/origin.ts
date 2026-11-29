import { appUrl, webAppOrigin } from '@onandon/events-core/config'

let warnedAboutOwnOrigin = false

/** The front end (`WEB_ORIGINS`), since `APP_URL` is this service's; the request's origin only when neither is set. */
export function contentOrigin(requestUrl: string): string {
  const origin = webAppOrigin()
  // With `WEB_ORIGINS` unset, `webAppOrigin()` falls back to this service and publishes links readers keep: warn loudly.
  // Compared as parsed origins, since `appUrl()` is not normalized and a trailing slash would hide the alarm.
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

// Where this front end's API lives. Two readers, because the browser and the
// SSR render do not necessarily reach the same URL.

/**
 * The origin the *browser* calls, inlined at build time.
 *
 * Empty is the recommended arrangement rather than a missing setting: with the
 * API proxied under this app's own hostname every request is same-origin, so
 * the session cookie needs no `Domain` and no CORS entry, and the atproto
 * client id — which is a URL on this origin — does not move. Setting it points
 * the browser straight at another origin instead, which then has to appear in
 * the service's `WEB_ORIGINS` allowlist and hand out a cookie this host can
 * send.
 */
export function publicApiBaseUrl(): string {
  return import.meta.env.VITE_API_BASE_URL ?? ''
}

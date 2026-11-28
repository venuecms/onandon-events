// Where this front end's API lives. Two readers, because the browser and the
// SSR render do not necessarily reach the same URL.

/**
 * The origin the *browser* calls, inlined at build time.
 *
 * Empty is the recommended arrangement rather than a missing setting: with the
 * API proxied under this app's own hostname every request is same-origin, so
 * the session cookie needs no `Domain` and no CORS entry, and `/oauth/*` stays
 * here — which is the atproto client identity every grant in existence was
 * given to. Setting it points the browser at another origin, which then has to
 * appear in the service's `WEB_ORIGINS`, write the cookie from its own
 * `/oauth/callback`, and take the one-time re-consent that moving a client id
 * costs. See the README.
 *
 * A trailing slash is stripped: every caller joins a rooted path onto this,
 * and `https://api.host//api/v2/media/…` is a path the service does not serve.
 */
export function publicApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
}

/**
 * The base a server render or a server route calls: its own `API_BASE_URL`,
 * handed in by the caller so this module reads no server environment, falling
 * back to the browser's.
 *
 * An empty value counts as unset — it is how a dashboard says "not set", and
 * keeping the empty string would skip a browser origin that is configured.
 */
export function apiBaseUrlFrom(configured: string | undefined): string {
  const base = (configured ?? '').replace(/\/+$/, '')
  return base === '' ? publicApiBaseUrl() : base
}

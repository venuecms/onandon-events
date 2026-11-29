import { parsesUrl, withScheme } from '@onandon/events-core/config'

// Where this front end's API lives. Two readers, because the browser and the
// SSR render do not necessarily reach the same URL.

let warnedBadBase = false

/**
 * A configured base, normalised, or empty if it is not a URL at all.
 *
 * `withScheme` is core's, the same rule `APP_URL` and `WEB_ORIGINS` get: a
 * dashboard field invites `api-events.onandon.cc`, and left as typed that is a
 * *relative* path — so every browser call would go to the app's own origin
 * under a path it does not serve, while SSR, which joins its own absolute base,
 * kept working. An unparseable value degrades to same-origin, which is the
 * recommended arrangement anyway, rather than making every request throw.
 *
 * A trailing slash is stripped: every caller joins a rooted path onto this, and
 * `https://api.host//api/v2/media/…` is a path the service does not serve.
 */
function readBase(configured: string | undefined): string {
  const raw = (configured ?? '').trim()
  if (raw === '') return ''
  // A rooted path is same-origin with a prefix — `/api` in front of a rewrite
  // — and it is a base, not a host: handed to `withScheme` it becomes
  // `https:///api`, which parses with `api` as the hostname and sends every
  // call to a machine that does not exist.
  if (raw.startsWith('/')) return raw.replace(/\/+$/, '')
  const url = withScheme(raw)
  // Parsed before the slashes are stripped, not after: the two in `https://`
  // are the scheme's, and taking them off first leaves `https:`, which
  // `withScheme` then reads as a hostname and parses happily.
  //
  // `parsesUrl`, not the obvious `canParse`: core's reader, for the reason
  // stated there — this is read on the first paint of every page.
  if (!parsesUrl(url)) {
    if (!warnedBadBase) {
      warnedBadBase = true
      console.error(`the API base URL is not a valid URL, ignoring it: ${raw}`)
    }
    return ''
  }
  return url.replace(/\/+$/, '')
}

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
 * Normalised by `readBase` above, which is where the scheme and the trailing
 * slash are dealt with.
 */
export function publicApiBaseUrl(): string {
  return readBase(import.meta.env.VITE_API_BASE_URL)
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
  const base = readBase(configured)
  return base === '' ? publicApiBaseUrl() : base
}

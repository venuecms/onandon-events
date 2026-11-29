import { parsesUrl, withScheme } from '@onandon/events-core/config'

let warnedBadBase = false

/** A configured base, normalised: schemed, no trailing slash, or empty if unparseable. */
function readBase(configured: string | undefined): string {
  const raw = (configured ?? '').trim()
  if (raw === '') return ''
  // A rooted path is a same-origin prefix; `withScheme` would make `/api` a hostname.
  if (raw.startsWith('/')) return raw.replace(/\/+$/, '')
  const url = withScheme(raw)
  // Parsed before the slashes are stripped, or `https:` reads as a hostname.
  // `parsesUrl`, not `canParse`: see core's reader.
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
 * The origin the browser calls, inlined at build time. Empty means same-origin
 * (the recommended setup); any other origin must be in the service's
 * `WEB_ORIGINS`. See the README.
 */
export function publicApiBaseUrl(): string {
  return readBase(import.meta.env.VITE_API_BASE_URL)
}

/** `API_BASE_URL` for server code, passed in so this module reads no server env; empty counts as unset. */
export function apiBaseUrlFrom(configured: string | undefined): string {
  const base = readBase(configured)
  return base === '' ? publicApiBaseUrl() : base
}

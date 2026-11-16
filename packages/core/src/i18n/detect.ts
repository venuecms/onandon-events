// Which language a request gets, as pure functions over the viewer's pick (a
// cookie) and their browser's preference (Accept-Language). No request or DOM
// access, so this module is safe in both bundles.

import { DEFAULT_LOCALE, SUPPORTED_LOCALES, isLocale } from './locales.ts'
import type { Locale } from './locales.ts'

// A cookie rather than localStorage, because the server renders translated
// HTML: a language applied after hydration would flash English and ship
// `<html lang="en">` to every crawler. Not HttpOnly, so the picker can set it
// without a round trip.
export const LOCALE_COOKIE = 'venue-locale'

const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** `Set-Cookie` value persisting a pick. */
export function localeCookie(
  locale: Locale,
  options: { secure: boolean } = { secure: true },
): string {
  const parts = [
    `${LOCALE_COOKIE}=${locale}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${LOCALE_COOKIE_MAX_AGE}`,
  ]
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

// `decodeURIComponent` throws on a malformed escape, and the cookie is the one
// input a viewer can edit by hand. The raw value then fails `isLocale`, which
// is the same "no pick" outcome as any other tampered value.
function decodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * The locale named by a `Cookie` header or `document.cookie`, or null when it
 * holds no usable pick.
 *
 * Null rather than the default so callers can tell "no pick" from "a pick that
 * happens to be English" — only the first falls through to Accept-Language.
 */
export function localeFromCookies(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    if (pair.slice(0, eq).trim() !== LOCALE_COOKIE) continue
    const value = decodeCookieValue(pair.slice(eq + 1).trim())
    // `continue`, not `return null`: one header can carry this cookie twice
    // under different Path or Domain scopes, and returning on the first pair
    // let a stale value mask the real pick behind it.
    if (isLocale(value)) return value
  }
  return null
}

/**
 * The best supported locale named by an `Accept-Language` header, or null.
 *
 * Honours q-weights, and matches on the language subtag so `de-AT`, `de-CH`
 * and `de` all find the German catalog.
 */
export function localeFromAcceptLanguage(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null

  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';')
      // Case-insensitive: RFC 9110 parameter names are, so `de;Q=0.1` is a
      // legal way to say what `de;q=0.1` says.
      const q = params
        .map((p) => p.trim())
        .find((p) => p.toLowerCase().startsWith('q='))
        ?.slice(2)
      // An unparseable q is ignored, leaving the default weight of 1 — not
      // zeroed, which the `quality > 0` filter below would drop outright.
      const parsed = q === undefined ? 1 : Number.parseFloat(q)
      const quality = Number.isFinite(parsed) ? parsed : 1
      return {
        language: tag.trim().toLowerCase().split('-')[0],
        quality,
        // Ties keep the header's own order; a bare sort is not required to be
        // stable on equal keys.
        index,
      }
    })
    // q=0 means "explicitly not this language".
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)

  for (const entry of ranked) {
    // `*` is "anything else will do", so it names no locale. `continue`, not
    // `break`: a client can rank a language under it — `de;q=0.8, *;q=0.9`.
    if (entry.language === '*') continue
    const match = SUPPORTED_LOCALES.find((locale) => locale === entry.language)
    if (match) return match
  }
  return null
}

/**
 * The locale for a request. The one place the precedence lives, so the server
 * resolver and the client's re-read of the same cookie cannot disagree.
 */
export function resolveLocale(headers: {
  cookie?: string | null
  acceptLanguage?: string | null
}): Locale {
  return (
    localeFromCookies(headers.cookie) ??
    localeFromAcceptLanguage(headers.acceptLanguage) ??
    DEFAULT_LOCALE
  )
}

/**
 * The same answer for a request object. Takes the request rather than reaching
 * for the framework's ambient one (VEN-1109), so whatever ends up serving the
 * locale — a TanStack server fn today, a Hono route after VEN-1111 — is only
 * the thing that *finds* the request.
 */
export function localeFromRequest(request: {
  headers: Pick<Headers, 'get'>
}): Locale {
  return resolveLocale({
    cookie: request.headers.get('cookie'),
    acceptLanguage: request.headers.get('accept-language'),
  })
}

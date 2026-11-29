import { DEFAULT_LOCALE, SUPPORTED_LOCALES, isLocale } from './locales.ts'
import type { Locale } from './locales.ts'

// A cookie, not localStorage: the server renders translated HTML. Not
// HttpOnly, so the picker can set it without a round trip.
export const LOCALE_COOKIE = 'venue-locale'

const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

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

function decodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Null rather than the default, so only "no pick" falls through to Accept-Language. */
export function localeFromCookies(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    if (pair.slice(0, eq).trim() !== LOCALE_COOKIE) continue
    const value = decodeCookieValue(pair.slice(eq + 1).trim())
    // `continue`: the cookie can appear twice under different Path/Domain
    // scopes, and a stale first value must not mask the real pick.
    if (isLocale(value)) return value
  }
  return null
}

export function localeFromAcceptLanguage(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null

  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';')
      // RFC 9110 parameter names are case-insensitive (`de;Q=0.1`).
      const q = params
        .map((p) => p.trim())
        .find((p) => p.toLowerCase().startsWith('q='))
        ?.slice(2)
      // An unparseable q keeps weight 1 rather than being filtered out as 0.
      const parsed = q === undefined ? 1 : Number.parseFloat(q)
      const quality = Number.isFinite(parsed) ? parsed : 1
      return {
        language: tag.trim().toLowerCase().split('-')[0],
        quality,
        // Ties keep header order; sort stability is not relied on.
        index,
      }
    })
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)

  for (const entry of ranked) {
    // `continue`, not `break`: a client can rank a language under `*`.
    if (entry.language === '*') continue
    const match = SUPPORTED_LOCALES.find((locale) => locale === entry.language)
    if (match) return match
  }
  return null
}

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

export function localeFromRequest(request: {
  headers: Pick<Headers, 'get'>
}): Locale {
  return resolveLocale({
    cookie: request.headers.get('cookie'),
    acceptLanguage: request.headers.get('accept-language'),
  })
}

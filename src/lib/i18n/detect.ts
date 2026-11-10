// Which language a request gets, as pure functions over the two things that
// can say: the viewer's own pick (a cookie) and their browser's preference
// (Accept-Language). No request access and no DOM access, so this module is
// safe in both bundles and is where the precedence rules are tested.
//
// Precedence is pick > header > English. The cookie wins unconditionally
// because it is the only one of the two the viewer chose on purpose: a
// Swedish-locale browser that was told to show the site in English must not
// be argued with on the next navigation.

import { DEFAULT_LOCALE, SUPPORTED_LOCALES, isLocale } from './locales'
import type { Locale } from './locales'

/**
 * Name of the cookie holding the viewer's explicit pick.
 *
 * A cookie rather than localStorage — which is where the theme lives — because
 * the server has to render translated HTML. A language applied after hydration
 * would flash English first, ship `<html lang="en">` to every crawler and
 * screen reader, and leave the document's prose disagreeing with its own
 * markup. Readable by both sides (no `HttpOnly`) so the picker can set it
 * without a round trip.
 */
export const LOCALE_COOKIE = 'venue-locale'

// A year: a language preference is not a session-scoped fact, and the
// alternative is a viewer re-picking after every cookie expiry.
const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/**
 * `Set-Cookie` value persisting a pick.
 *
 * Not `HttpOnly` (the client picker writes it) and `SameSite=Lax` so a
 * cross-site navigation into the site still arrives in the chosen language.
 */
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

/**
 * A cookie value, percent-decoding it where that is possible.
 *
 * `decodeURIComponent` throws `URIError` on a malformed escape — a bare `%`,
 * or a lone surrogate — and the cookie is the one input here a viewer can
 * edit by hand. Thrown from the request path it would take the whole document
 * down rather than falling through to Accept-Language, which is the thing the
 * caller's own comment promises. The raw value is returned instead and then
 * fails `isLocale`, which is the same "no pick" outcome as any other tampered
 * value.
 */
function decodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * The locale named by a `Cookie` header or a `document.cookie` string, or null
 * when it holds no usable pick.
 *
 * Returns null rather than the default so callers can tell "no pick" from "a
 * pick that happens to be English" — the first falls through to
 * Accept-Language, the second must not.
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
    // A tampered or stale value (a locale we have since dropped) is treated as
    // no pick at all, so it falls through to the header instead of pinning the
    // viewer to a catalog that no longer exists.
    //
    // `continue`, not `return null`: a header can carry the same cookie name
    // twice when two were set under different Path or Domain scopes, and
    // returning on the first pair let a stale `venue-locale=xx` mask the real
    // pick sitting right behind it. Scanning on takes the first *usable* one,
    // which is the best reading available — RFC 6265 gives no ordering a
    // server can rely on to pick "the right" duplicate.
    if (isLocale(value)) return value
  }
  return null
}

/**
 * The best supported locale named by an `Accept-Language` header, or null.
 *
 * Honours q-weights, because browsers send them and the order of the list is
 * not the order of preference when they differ. Matches on the language
 * subtag, so `de-AT`, `de-CH` and `de` all find the German catalog — the
 * alternative is a regional browser locale falling through to English for
 * want of a country-specific catalog nobody is going to write.
 */
export function localeFromAcceptLanguage(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null

  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';')
      // `q` matched case-insensitively: RFC 9110 makes parameter names
      // case-insensitive, so `de;Q=0.1` is a legal way to say what
      // `de;q=0.1` says. Matching only the lowercase form read `Q=0.1` as no
      // q at all and so as q=1 — which inverted the viewer's stated order and
      // handed them the language they had down-weighted.
      const q = params
        .map((p) => p.trim())
        .find((p) => p.toLowerCase().startsWith('q='))
        ?.slice(2)
      // A q we cannot parse is *ignored*, leaving the entry at the default
      // weight of 1 — not zeroed. Zeroing it meant the `quality > 0` filter
      // below dropped the language outright, so `Accept-Language: de;q=`
      // served English to a German browser over one malformed parameter.
      // `q=0` still means "explicitly not this one", because that parses.
      const parsed = q === undefined ? 1 : Number.parseFloat(q)
      const quality = Number.isFinite(parsed) ? parsed : 1
      return {
        // The language subtag, lowercased: tags are case-insensitive and
        // `SV-SE` is a header a client may legitimately send.
        language: tag.trim().toLowerCase().split('-')[0],
        quality,
        // Ties keep the header's own order, which is the client's stated
        // preference; a bare sort is not required to be stable on equal keys.
        index,
      }
    })
    // q=0 means "explicitly not this language" and must never be selected.
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)

  for (const entry of ranked) {
    // `*` is "anything else will do", which is the default rather than a
    // specific match — matching it would pin a wildcard to whichever locale
    // happens to be first in SUPPORTED_LOCALES.
    //
    // `continue`, not `break`: the wildcard says nothing about the entries
    // *below* it, and a client can legitimately rank one under it —
    // `de;q=0.8, *;q=0.9` means "ideally anything, German is fine too", where
    // breaking threw German away and served English to a German browser.
    // Skipping the wildcard and reading on honours what the client named.
    if (entry.language === '*') continue
    const match = SUPPORTED_LOCALES.find((locale) => locale === entry.language)
    if (match) return match
  }
  return null
}

/**
 * The locale for a request, from its cookie and `Accept-Language` headers.
 *
 * The one place the precedence lives, so the server resolver and the client's
 * re-read of the same cookie cannot disagree about it.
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

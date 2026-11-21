// Which language a request gets. The precedence (explicit pick > browser
// preference > English) decides whether a viewer can override their browser at
// all, so each rung is asserted on its own and against the one above it.
import { describe, expect, it } from 'vitest'
import {
  LOCALE_COOKIE,
  localeCookie,
  localeFromAcceptLanguage,
  localeFromCookies,
  localeFromRequest,
  resolveLocale,
} from './detect.ts'

describe('localeFromCookies', () => {
  it('reads the pick out of a cookie header beside others', () => {
    expect(
      localeFromCookies(`atoll_sid=abc; ${LOCALE_COOKIE}=sv; venue-dark=1`),
    ).toBe('sv')
  })

  it('tolerates the spacing a document.cookie string comes with', () => {
    expect(localeFromCookies(`${LOCALE_COOKIE}=de`)).toBe('de')
    expect(localeFromCookies(`  ${LOCALE_COOKIE} = de `)).toBe('de')
  })

  it('answers null for no cookie, so the header gets a turn', () => {
    expect(localeFromCookies(null)).toBeNull()
    expect(localeFromCookies('')).toBeNull()
    expect(localeFromCookies('atoll_sid=abc')).toBeNull()
  })

  // The cookie is viewer-writable by design (the picker sets it), so its value
  // is untrusted input.
  it('rejects a value that is not a supported locale', () => {
    expect(localeFromCookies(`${LOCALE_COOKIE}=fr`)).toBeNull()
    expect(localeFromCookies(`${LOCALE_COOKIE}=`)).toBeNull()
    expect(localeFromCookies(`${LOCALE_COOKIE}=../../etc/passwd`)).toBeNull()
  })

  // "English" has to be distinguishable from "unset", or a viewer who picks
  // English on a Swedish browser is overridden on their next navigation.
  it('reports an explicit English pick rather than null', () => {
    expect(localeFromCookies(`${LOCALE_COOKIE}=en`)).toBe('en')
  })

  // A name that merely ends with the cookie's name is a different cookie.
  it('does not match a cookie whose name only ends with ours', () => {
    expect(localeFromCookies(`x-${LOCALE_COOKIE}=sv`)).toBeNull()
  })
})

describe('localeFromAcceptLanguage', () => {
  it('takes the first supported language in the list', () => {
    expect(localeFromAcceptLanguage('sv,en;q=0.9')).toBe('sv')
  })

  it('matches a regional tag to its language catalog', () => {
    expect(localeFromAcceptLanguage('de-AT')).toBe('de')
    expect(localeFromAcceptLanguage('es-419,es;q=0.9')).toBe('es')
    expect(localeFromAcceptLanguage('SV-SE')).toBe('sv')
  })

  it('skips languages it has no catalog for', () => {
    expect(localeFromAcceptLanguage('fr-FR,fr;q=0.9,sk;q=0.8')).toBe('sk')
  })

  // Order and preference differ whenever q-weights are present, and browsers
  // do send them.
  it('honours q-weights over list order', () => {
    expect(localeFromAcceptLanguage('en;q=0.3,de;q=0.9')).toBe('de')
  })

  it('treats q=0 as a refusal of that language', () => {
    expect(localeFromAcceptLanguage('de;q=0,sv;q=0.5')).toBe('sv')
    expect(localeFromAcceptLanguage('de;q=0')).toBeNull()
  })

  // `*` means "any", which is the default — not whichever locale happens to
  // sort first in the supported list.
  it('does not resolve a wildcard to a specific language', () => {
    expect(localeFromAcceptLanguage('*')).toBeNull()
    expect(localeFromAcceptLanguage('fr,*;q=0.5')).toBeNull()
  })

  it('still reads a supported language ranked below the wildcard', () => {
    // The wildcard says nothing about the entries under it. Breaking out of
    // the ranked list on `*` threw them away, so a client saying "ideally
    // anything, German is fine too" got English.
    expect(localeFromAcceptLanguage('de;q=0.8, *;q=0.9')).toBe('de')
    expect(localeFromAcceptLanguage('*;q=0.9, sv;q=0.1')).toBe('sv')
    // The wildcard still does not itself select one.
    expect(localeFromAcceptLanguage('fr;q=0.8, *;q=0.9')).toBeNull()
    // And a higher-ranked supported language still wins outright.
    expect(localeFromAcceptLanguage('sv;q=0.9, de;q=0.8, *;q=1')).toBe('sv')
  })

  it('answers null for nothing usable', () => {
    expect(localeFromAcceptLanguage(null)).toBeNull()
    expect(localeFromAcceptLanguage('')).toBeNull()
    expect(localeFromAcceptLanguage('fr-FR')).toBeNull()
  })
})

describe('resolveLocale', () => {
  it('prefers the explicit pick over the browser preference', () => {
    expect(
      resolveLocale({
        cookie: `${LOCALE_COOKIE}=en`,
        acceptLanguage: 'sv-SE,sv;q=0.9',
      }),
    ).toBe('en')
  })

  it('falls through to the browser when there is no pick', () => {
    expect(
      resolveLocale({ cookie: 'atoll_sid=abc', acceptLanguage: 'sk,cs;q=0.8' }),
    ).toBe('sk')
  })

  it('falls back to English when neither says anything', () => {
    expect(resolveLocale({})).toBe('en')
    expect(resolveLocale({ cookie: null, acceptLanguage: 'fr' })).toBe('en')
  })
})

describe('localeCookie', () => {
  it('persists the pick on every path for a year', () => {
    const value = localeCookie('sk')
    expect(value).toContain(`${LOCALE_COOKIE}=sk`)
    expect(value).toContain('Path=/')
    expect(value).toContain(`Max-Age=${60 * 60 * 24 * 365}`)
  })

  // The picker writes this from client JS, so HttpOnly would make it unusable.
  it('is readable by the client and survives a cross-site arrival', () => {
    const value = localeCookie('de')
    expect(value).not.toContain('HttpOnly')
    expect(value).toContain('SameSite=Lax')
  })

  it('omits Secure for a plain-http origin', () => {
    expect(localeCookie('de', { secure: false })).not.toContain('Secure')
    expect(localeCookie('de', { secure: true })).toContain('Secure')
  })

  // What it writes has to be what reading it back finds, or a pick appears to
  // do nothing.
  it('round-trips through localeFromCookies', () => {
    expect(localeFromCookies(localeCookie('es').split(';')[0])).toBe('es')
  })
})

describe('header and cookie edge cases', () => {
  it('reads an uppercase q, which RFC 9110 makes legal', () => {
    // Parameter names are case-insensitive. Matching only `q=` read `Q=0.1`
    // as "no q given" and so as q=1, which inverted the stated preference and
    // served the language the viewer had down-weighted.
    expect(localeFromAcceptLanguage('de;Q=0.1, en;Q=0.9')).toBe('en')
    expect(localeFromAcceptLanguage('de;q=0.1, en;q=0.9')).toBe('en')
    expect(localeFromAcceptLanguage('sv;Q=0')).toBeNull()
  })

  it('ignores a q it cannot parse rather than dropping the language', () => {
    // One malformed parameter is not a reason to serve English to a German
    // browser. Zeroing an unparseable q put it under the `> 0` filter, which
    // discarded the entry outright.
    expect(localeFromAcceptLanguage('de;q=')).toBe('de')
    expect(localeFromAcceptLanguage('de;q=banana')).toBe('de')
    // At the default weight of 1, so it still loses to nothing and ties on
    // header order.
    expect(localeFromAcceptLanguage('de;q=, sv;q=0.5')).toBe('de')
    // An explicit q=0 parses, so it keeps meaning "not this one".
    expect(localeFromAcceptLanguage('de;q=0, sv')).toBe('sv')
  })

  it('looks past a duplicate cookie that holds no usable pick', () => {
    // Two cookies of one name arrive when they were set under different Path
    // or Domain scopes. RFC 6265 gives the server no ordering to trust, so
    // the first *usable* value is the best available reading — where stopping
    // at the first pair let a stale value mask the real pick behind it.
    expect(localeFromCookies('venue-locale=xx; venue-locale=sv')).toBe('sv')
    expect(localeFromCookies('venue-locale=sv; venue-locale=xx')).toBe('sv')
    // Still null when none of them is usable.
    expect(localeFromCookies('venue-locale=xx; venue-locale=zz')).toBeNull()
  })

  it('survives a cookie a hand has edited into invalid percent-escapes', () => {
    // decodeURIComponent throws URIError on these; thrown from the request
    // path it would take the document down instead of falling through.
    expect(localeFromCookies('venue-locale=%E0%A4%A')).toBeNull()
    expect(localeFromCookies('venue-locale=%')).toBeNull()
    // And a correctly escaped value still decodes.
    expect(localeFromCookies('venue-locale=%73%76')).toBe('sv')
  })
})

describe('localeFromRequest', () => {
  function request(headers: Record<string, string>) {
    return new Request('https://events.onandon.cc/', { headers })
  }

  it('reads the pick a request carries', () => {
    expect(
      localeFromRequest(
        request({ cookie: 'venue-locale=sv', 'accept-language': 'de' }),
      ),
    ).toBe('sv')
  })

  it('falls through to the browser preference with no pick', () => {
    expect(
      localeFromRequest(request({ 'accept-language': 'de-AT,de;q=0.9' })),
    ).toBe('de')
  })

  it('defaults for a request that says nothing about language', () => {
    expect(localeFromRequest(request({}))).toBe('en')
  })
})

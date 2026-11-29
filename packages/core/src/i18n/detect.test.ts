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

  it('rejects a value that is not a supported locale', () => {
    expect(localeFromCookies(`${LOCALE_COOKIE}=fr`)).toBeNull()
    expect(localeFromCookies(`${LOCALE_COOKIE}=`)).toBeNull()
    expect(localeFromCookies(`${LOCALE_COOKIE}=../../etc/passwd`)).toBeNull()
  })

  it('reports an explicit English pick rather than null', () => {
    expect(localeFromCookies(`${LOCALE_COOKIE}=en`)).toBe('en')
  })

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

  it('honours q-weights over list order', () => {
    expect(localeFromAcceptLanguage('en;q=0.3,de;q=0.9')).toBe('de')
  })

  it('treats q=0 as a refusal of that language', () => {
    expect(localeFromAcceptLanguage('de;q=0,sv;q=0.5')).toBe('sv')
    expect(localeFromAcceptLanguage('de;q=0')).toBeNull()
  })

  it('does not resolve a wildcard to a specific language', () => {
    expect(localeFromAcceptLanguage('*')).toBeNull()
    expect(localeFromAcceptLanguage('fr,*;q=0.5')).toBeNull()
  })

  it('still reads a supported language ranked below the wildcard', () => {
    expect(localeFromAcceptLanguage('de;q=0.8, *;q=0.9')).toBe('de')
    expect(localeFromAcceptLanguage('*;q=0.9, sv;q=0.1')).toBe('sv')
    expect(localeFromAcceptLanguage('fr;q=0.8, *;q=0.9')).toBeNull()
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

  it('is readable by the client and survives a cross-site arrival', () => {
    const value = localeCookie('de')
    expect(value).not.toContain('HttpOnly')
    expect(value).toContain('SameSite=Lax')
  })

  it('omits Secure for a plain-http origin', () => {
    expect(localeCookie('de', { secure: false })).not.toContain('Secure')
    expect(localeCookie('de', { secure: true })).toContain('Secure')
  })

  it('round-trips through localeFromCookies', () => {
    expect(localeFromCookies(localeCookie('es').split(';')[0])).toBe('es')
  })
})

describe('header and cookie edge cases', () => {
  it('reads an uppercase q, which RFC 9110 makes legal', () => {
    expect(localeFromAcceptLanguage('de;Q=0.1, en;Q=0.9')).toBe('en')
    expect(localeFromAcceptLanguage('de;q=0.1, en;q=0.9')).toBe('en')
    expect(localeFromAcceptLanguage('sv;Q=0')).toBeNull()
  })

  it('ignores a q it cannot parse rather than dropping the language', () => {
    expect(localeFromAcceptLanguage('de;q=')).toBe('de')
    expect(localeFromAcceptLanguage('de;q=banana')).toBe('de')
    expect(localeFromAcceptLanguage('de;q=, sv;q=0.5')).toBe('de')
    expect(localeFromAcceptLanguage('de;q=0, sv')).toBe('sv')
  })

  it('looks past a duplicate cookie that holds no usable pick', () => {
    expect(localeFromCookies('venue-locale=xx; venue-locale=sv')).toBe('sv')
    expect(localeFromCookies('venue-locale=sv; venue-locale=xx')).toBe('sv')
    expect(localeFromCookies('venue-locale=xx; venue-locale=zz')).toBeNull()
  })

  it('survives a cookie a hand has edited into invalid percent-escapes', () => {
    expect(localeFromCookies('venue-locale=%E0%A4%A')).toBeNull()
    expect(localeFromCookies('venue-locale=%')).toBeNull()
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

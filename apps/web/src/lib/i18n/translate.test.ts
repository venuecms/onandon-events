// VEN-1096: the function every translated string goes through, and the
// fallback behind it.
import { describe, expect, it } from 'vitest'
import { defaultTranslator, translate, translatorFor } from './translate'
import { CATALOGS } from './messages'
import { SUPPORTED_LOCALES } from './locales'

describe('translate', () => {
  it('returns the locale’s copy for a plain key', () => {
    expect(translate('en', 'nav.saved')).toBe('Saved')
    expect(translate('sv', 'nav.saved')).toBe('Sparat')
    expect(translate('de', 'nav.saved')).toBe('Gespeichert')
    expect(translate('es', 'nav.saved')).toBe('Guardados')
    expect(translate('sk', 'nav.saved')).toBe('Uložené')
  })

  it('interpolates named params', () => {
    expect(translate('en', 'welcome.title', { brand: 'on+on events' })).toBe(
      'Welcome to on+on events',
    )
    expect(translate('sk', 'welcome.title', { brand: 'on+on events' })).toBe(
      'Vitaj v on+on events',
    )
  })

  // The whole reason plural selection is a CLDR lookup rather than a count
  // check: English and Slovak disagree about 3, and Slovak about 5.
  it('selects the plural form the locale’s rules call for', () => {
    expect(translate('en', 'map.pinEvents', { count: 1 })).toBe('1 event')
    expect(translate('en', 'map.pinEvents', { count: 3 })).toBe('3 events')

    expect(translate('sk', 'map.pinEvents', { count: 1 })).toBe('1 podujatie')
    expect(translate('sk', 'map.pinEvents', { count: 3 })).toBe('3 podujatia')
    expect(translate('sk', 'map.pinEvents', { count: 5 })).toBe('5 podujatí')
    expect(translate('sk', 'map.pinEvents', { count: 0 })).toBe('0 podujatí')
  })

  it('carries a count and a name into the same message', () => {
    expect(
      translate('de', 'saved.unavailable', { count: 1, brand: 'Venue' }),
    ).toBe('1 gespeicherte Veranstaltung ist nicht im Venue-Index.')
    expect(
      translate('de', 'saved.unavailable', { count: 4, brand: 'Venue' }),
    ).toBe('4 gespeicherte Veranstaltungen sind nicht im Venue-Index.')
  })

  // Every key in every locale has to produce a non-empty string with no
  // placeholder left in it. Params are supplied generically, so this also
  // proves no message interpolates a name the catalogs don't agree on.
  it('formats every key in every locale with nothing left unfilled', () => {
    const params = {
      brand: 'on+on events',
      count: 2,
      city: 'Malmö',
      place: 'Malmö',
      label: 'Ada',
      name: 'Ada',
      who: 'Ada',
      subject: 'Fylkingen',
      kind: 'tag',
      value: 'drone',
      radius: 25,
      status: 'going',
      followed: 1,
      total: 3,
      what: 'events',
      // The newer placeholders: the map pin's venue, the inexact match label
      // the events listing prints ("24+"), and the plotted-of-matched count.
      where: 'Berghain',
      plotted: 9,
      // The compose dialog's chip, named on the button that removes it.
      tag: 'drone',
      // And the place its address lookup resolved, printed under the field.
      address: 'Fylkingen, Stockholm, SE',
      lat: '59.3157',
      lng: '18.0506',
    }
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(CATALOGS[locale])) {
        // The generic call site cannot satisfy the per-key param types, which
        // is exactly what those types are for; this one sweep opts out so it
        // can cover all of them at once.
        const rendered = (
          translate as (l: string, k: string, p: object) => string
        )(locale, key, params)
        expect(rendered, `${locale}/${key}`).not.toBe('')
        expect(
          rendered,
          `${locale}/${key} has an unfilled placeholder`,
        ).not.toMatch(/\{[A-Za-z][A-Za-z0-9]*\}/)
      }
    }
  })
})

describe('translatorFor', () => {
  it('binds the locale', () => {
    const t = translatorFor('es')
    expect(t('nav.map')).toBe('Mapa')
    expect(t('map.pinEvents', { count: 1 })).toBe('1 evento')
  })

  it('defaultTranslator answers in English', () => {
    expect(defaultTranslator('nav.map')).toBe('Map')
  })
})

// VEN-1096 review follow-up: `translate` is typed so a bad key cannot reach
// it, but keys also travel through *data* — a cached payload's `titleKey`, a
// nav row's `labelKey` — and that data can be older than the build reading it.
// Both shapes have to come back as a string a React child can be.
describe('translate: a key that is not in the catalogs', () => {
  // The generic signature is what these deliberately step around.
  const loose = translate as (l: string, k: unknown) => string

  it('renders the key for one this build has renamed away', () => {
    expect(loose('sv', 'pack.gone.title')).toBe('pack.gone.title')
  })

  it('renders something rather than nothing for a missing key', () => {
    // `t(pack.titleKey)` on a payload that carries no titleKey at all.
    expect(loose('sv', undefined)).toBe('undefined')
    expect(typeof loose('sv', undefined)).toBe('string')
  })

  it('never reaches Object.prototype for a key-shaped member name', () => {
    for (const key of ['__proto__', 'toString', 'constructor', 'valueOf']) {
      expect(typeof loose('sv', key), key).toBe('string')
      expect(loose('sv', key), key).toBe(key)
    }
  })
})

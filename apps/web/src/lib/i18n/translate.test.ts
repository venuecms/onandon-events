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
    expect(translate('en', 'welcome.title', { brand: 'Acme' })).toBe(
      'Welcome to Acme',
    )
    expect(translate('sk', 'welcome.title', { brand: 'Acme' })).toBe(
      'Vitaj v Acme',
    )
  })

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
      translate('de', 'saved.unavailable', { count: 1, brand: 'Acme' }),
    ).toBe('1 gespeicherte Veranstaltung ist nicht im Acme-Index.')
    expect(
      translate('de', 'saved.unavailable', { count: 4, brand: 'Acme' }),
    ).toBe('4 gespeicherte Veranstaltungen sind nicht im Acme-Index.')
  })

  it('formats every key in every locale with nothing left unfilled', () => {
    const params = {
      brand: 'Acme',
      company: 'Acme',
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
      where: 'Berghain',
      plotted: 9,
      tag: 'drone',
      address: 'Fylkingen, Stockholm, SE',
      lat: '59.3157',
      lng: '18.0506',
    }
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(CATALOGS[locale])) {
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

describe('translate: a key that is not in the catalogs', () => {
  const loose = translate as (l: string, k: unknown) => string

  it('renders the key for one this build has renamed away', () => {
    expect(loose('sv', 'pack.gone.title')).toBe('pack.gone.title')
  })

  it('renders something rather than nothing for a missing key', () => {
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

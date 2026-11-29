import { describe, expect, it } from 'vitest'
import { formatMessage, interpolate, selectPlural } from './format'
import type { PluralMessage } from './message'

const EVENTS: PluralMessage = {
  one: '{count} event',
  other: '{count} events',
}

describe('interpolate', () => {
  it('substitutes a named placeholder', () => {
    expect(interpolate('en', 'Welcome to {brand}', { brand: 'Acme' })).toBe(
      'Welcome to Acme',
    )
  })

  it('substitutes every occurrence and every name', () => {
    expect(
      interpolate('en', '{a} of {b}, {a} again', { a: 'one', b: 'two' }),
    ).toBe('one of two, one again')
  })

  it('stringifies numbers', () => {
    expect(interpolate('en', 'within {km} km', { km: 25 })).toBe('within 25 km')
  })

  it('leaves a template alone when there are no params', () => {
    expect(interpolate('en', 'Saved', undefined)).toBe('Saved')
  })

  it('leaves an unmatched placeholder verbatim', () => {
    expect(interpolate('en', 'near {city}', {})).toBe('near {city}')
  })

  it('ignores braces that are not placeholders', () => {
    expect(interpolate('en', 'use {{ or } alone', { a: 'x' })).toBe(
      'use {{ or } alone',
    )
    expect(interpolate('en', '{ spaced }', { ' spaced ': 'x' })).toBe(
      '{ spaced }',
    )
  })

  it('does not interpolate into an already-substituted value', () => {
    expect(interpolate('en', '{a}', { a: '{b}', b: 'nope' })).toBe('{b}')
  })
})

describe('selectPlural', () => {
  it('picks English one/other', () => {
    expect(selectPlural('en', EVENTS, 1)).toBe('{count} event')
    expect(selectPlural('en', EVENTS, 0)).toBe('{count} events')
    expect(selectPlural('en', EVENTS, 2)).toBe('{count} events')
  })

  it('picks the Slovak category CLDR specifies', () => {
    const sk: PluralMessage = {
      one: 'jedna',
      few: 'málo',
      many: 'veľa',
      other: 'ostatné',
    }
    expect(selectPlural('sk', sk, 1)).toBe('jedna')
    expect(selectPlural('sk', sk, 3)).toBe('málo')
    expect(selectPlural('sk', sk, 4)).toBe('málo')
    expect(selectPlural('sk', sk, 5)).toBe('ostatné')
    expect(selectPlural('sk', sk, 0)).toBe('ostatné')
    expect(selectPlural('sk', sk, 1.5)).toBe('veľa')
  })

  it('falls back to other for a category the catalog omits', () => {
    const sparse: PluralMessage = { other: 'ostatné' }
    expect(selectPlural('sk', sparse, 1)).toBe('ostatné')
    expect(selectPlural('sk', sparse, 3)).toBe('ostatné')
    expect(selectPlural('en', sparse, 1)).toBe('ostatné')
  })

  it('picks one/other for Swedish, German and Spanish', () => {
    for (const locale of ['sv', 'de', 'es'] as const) {
      expect(selectPlural(locale, EVENTS, 1)).toBe('{count} event')
      expect(selectPlural(locale, EVENTS, 0)).toBe('{count} events')
      expect(selectPlural(locale, EVENTS, 7)).toBe('{count} events')
    }
  })

  it('answers other for a non-finite count', () => {
    expect(selectPlural('en', EVENTS, Number.NaN)).toBe('{count} events')
    expect(selectPlural('en', EVENTS, Number.POSITIVE_INFINITY)).toBe(
      '{count} events',
    )
  })
})

describe('formatMessage', () => {
  it('interpolates a plain string message', () => {
    expect(formatMessage('en', 'Welcome to {brand}', { brand: 'Acme' })).toBe(
      'Welcome to Acme',
    )
  })

  it('selects then interpolates a plural message', () => {
    expect(formatMessage('en', EVENTS, { count: 1 })).toBe('1 event')
    expect(formatMessage('en', EVENTS, { count: 9 })).toBe('9 events')
  })

  it('selects on count even when the form does not print it', () => {
    const message: PluralMessage = { one: 'venue', other: 'venues' }
    expect(formatMessage('en', message, { count: 1 })).toBe('venue')
    expect(formatMessage('en', message, { count: 2 })).toBe('venues')
  })

  it('carries the other params into the selected form', () => {
    const message: PluralMessage = {
      one: '{count} event in {city}',
      other: '{count} events in {city}',
    }
    expect(formatMessage('sv', message, { count: 3, city: 'Malmö' })).toBe(
      '3 events in Malmö',
    )
  })
})

describe('interpolate: numbers', () => {
  it('groups a number the way the locale does', () => {
    const template = '{count} events'
    expect(interpolate('en', template, { count: 12345 })).toBe('12,345 events')
    expect(interpolate('de', template, { count: 12345 })).toBe('12.345 events')
    // A narrow no-break space, which a literal here would hide.
    for (const locale of ['sv', 'sk'] as const) {
      const out = interpolate(locale, template, { count: 12345 })
      expect(out).toMatch(/^12\s345 events$/u)
    }
  })

  it('leaves a string param exactly as it was given', () => {
    expect(interpolate('de', '{label} match', { label: '24+' })).toBe(
      '24+ match',
    )
    expect(interpolate('de', 'at {where}', { where: 'Berghain' })).toBe(
      'at Berghain',
    )
  })

  it('prints a non-finite number rather than Intl’s symbol for it', () => {
    expect(interpolate('en', '{count}', { count: Number.NaN })).toBe('NaN')
    expect(interpolate('en', '{count}', { count: Infinity })).toBe('Infinity')
  })
})

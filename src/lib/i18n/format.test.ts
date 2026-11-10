// VEN-1096: the two things that happen between a catalog entry and the page.
//
// The plural cases are the reason this goes through `Intl.PluralRules` rather
// than a count check: Slovak distinguishes 1 / 2–4 / fractions / everything
// else, so the `n === 1 ? singular : plural` that serves English silently
// produces wrong Slovak for the commonest counts on the page.
import { describe, expect, it } from 'vitest'
import { formatMessage, interpolate, selectPlural } from './format'
import type { PluralMessage } from './message'

const EVENTS: PluralMessage = {
  one: '{count} event',
  other: '{count} events',
}

describe('interpolate', () => {
  it('substitutes a named placeholder', () => {
    expect(interpolate('en', 'Welcome to {brand}', { brand: 'Atoll' })).toBe(
      'Welcome to Atoll',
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

  // A catalog typo in a language nobody on the team reads is the only way to
  // get here; `{city}` on the page is a legible bug, `undefined` is not.
  it('leaves an unmatched placeholder verbatim', () => {
    expect(interpolate('en', 'near {city}', {})).toBe('near {city}')
  })

  // Prose with a brace in it is not a malformed placeholder.
  it('ignores braces that are not placeholders', () => {
    expect(interpolate('en', 'use {{ or } alone', { a: 'x' })).toBe(
      'use {{ or } alone',
    )
    expect(interpolate('en', '{ spaced }', { ' spaced ': 'x' })).toBe(
      '{ spaced }',
    )
  })

  // Values come off records and venue labels, which can themselves contain
  // braces; re-scanning the output would let one become a placeholder.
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

  // Slovak: 1 is `one`, 2–4 are `few`, fractions are `many`, the rest `other`.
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

  // The guarantee that lets a catalog name only the forms its language uses.
  it('falls back to other for a category the catalog omits', () => {
    const sparse: PluralMessage = { other: 'ostatné' }
    expect(selectPlural('sk', sparse, 1)).toBe('ostatné')
    expect(selectPlural('sk', sparse, 3)).toBe('ostatné')
    expect(selectPlural('en', sparse, 1)).toBe('ostatné')
  })

  // German and Swedish agree with English on one/other; asserted so a future
  // catalog cannot quietly rely on a category their rules never select.
  it('picks one/other for Swedish, German and Spanish', () => {
    for (const locale of ['sv', 'de', 'es'] as const) {
      expect(selectPlural(locale, EVENTS, 1)).toBe('{count} event')
      expect(selectPlural(locale, EVENTS, 0)).toBe('{count} events')
      expect(selectPlural(locale, EVENTS, 7)).toBe('{count} events')
    }
  })

  // A count that arrived as NaN must not throw inside a render.
  it('answers other for a non-finite count', () => {
    expect(selectPlural('en', EVENTS, Number.NaN)).toBe('{count} events')
    expect(selectPlural('en', EVENTS, Number.POSITIVE_INFINITY)).toBe(
      '{count} events',
    )
  })
})

describe('formatMessage', () => {
  it('interpolates a plain string message', () => {
    expect(formatMessage('en', 'Welcome to {brand}', { brand: 'Atoll' })).toBe(
      'Welcome to Atoll',
    )
  })

  it('selects then interpolates a plural message', () => {
    expect(formatMessage('en', EVENTS, { count: 1 })).toBe('1 event')
    expect(formatMessage('en', EVENTS, { count: 9 })).toBe('9 events')
  })

  // The form chosen need not print the count — "Following" is the plural of
  // "Follow 1" — so selection must not depend on the placeholder being there.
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

// VEN-1096 review follow-up: an interpolated number is grouped for the
// viewer's language. The events listing prints the whole index total, which is
// five digits on a real index — `String(n)` gave every language "12345".
describe('interpolate: numbers', () => {
  it('groups a number the way the locale does', () => {
    const template = '{count} events'
    expect(interpolate('en', template, { count: 12345 })).toBe('12,345 events')
    expect(interpolate('de', template, { count: 12345 })).toBe('12.345 events')
    // Swedish and Slovak both group with a space — a narrow no-break space,
    // not an ASCII one, which is why this asserts on the digits around it
    // rather than on a literal the file cannot show.
    for (const locale of ['sv', 'sk'] as const) {
      const out = interpolate(locale, template, { count: 12345 })
      expect(out).toMatch(/^12\s345 events$/u)
    }
  })

  it('leaves a string param exactly as it was given', () => {
    // "24+" is a label the events listing builds for an inexact count, and
    // reformatting it would either mangle it or drop the plus.
    expect(interpolate('de', '{label} match', { label: '24+' })).toBe(
      '24+ match',
    )
    // A record value, which is never a number to group.
    expect(interpolate('de', 'at {where}', { where: 'Berghain' })).toBe(
      'at Berghain',
    )
  })

  it('prints a non-finite number rather than Intl’s symbol for it', () => {
    expect(interpolate('en', '{count}', { count: Number.NaN })).toBe('NaN')
    expect(interpolate('en', '{count}', { count: Infinity })).toBe('Infinity')
  })
})

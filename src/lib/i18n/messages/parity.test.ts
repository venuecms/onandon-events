// VEN-1096: the catalog invariants the type system cannot state.
//
// `LocaleCatalog` already guarantees that every locale has every key and keeps
// plural keys plural (see the drift cases in translate.test.ts). What it cannot
// see is what is *inside* a translated string — so a Swedish entry that dropped
// `{brand}`, or a German one that invented `{city}`, would typecheck and then
// render a sentence with a hole in it, or a literal `{city}` on the page.
//
// It also cannot know which plural categories a language actually uses. Slovak
// needs four and the others two, and an entry missing one of its language's
// categories silently falls back to `other` — correct English, wrong Slovak.
import { describe, expect, it } from 'vitest'
import { CATALOGS, en } from './index'
import { SUPPORTED_LOCALES } from '../locales'
import type { Locale } from '../locales'
import type { AnyCatalog, MessageKey } from './index'
import type { Message } from '../message'

const KEYS = Object.keys(en) as MessageKey[]

// The placeholder names in a message, across every plural form it has.
function placeholdersOf(message: Message): Set<string> {
  const forms = typeof message === 'string' ? [message] : Object.values(message)
  const names = new Set<string>()
  for (const form of forms) {
    for (const match of form.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
      names.add(match[1])
    }
  }
  return names
}

// The CLDR categories a language's rules can actually select, which is what a
// complete plural entry for that language has to cover. Derived from Intl
// rather than hard-coded, so this stays true if a locale is added.
function categoriesOf(locale: Locale): string[] {
  return new Intl.PluralRules(locale).resolvedOptions().pluralCategories
}

describe('catalog parity', () => {
  it('ships a catalog for every supported locale', () => {
    expect(Object.keys(CATALOGS).sort()).toEqual([...SUPPORTED_LOCALES].sort())
  })

  it('has keys to translate', () => {
    expect(KEYS.length).toBeGreaterThan(100)
  })

  describe.each(SUPPORTED_LOCALES)('%s', (locale) => {
    const catalog: AnyCatalog = CATALOGS[locale]

    it('has exactly the English keys', () => {
      expect(Object.keys(catalog).sort()).toEqual([...KEYS].sort())
    })

    it('interpolates exactly the placeholders English does', () => {
      const mismatched: string[] = []
      for (const key of KEYS) {
        const expected = [...placeholdersOf(en[key])].sort()
        const actual = [...placeholdersOf(catalog[key])].sort()
        if (expected.join(',') !== actual.join(',')) {
          mismatched.push(`${key}: expected [${expected}], got [${actual}]`)
        }
      }
      expect(mismatched).toEqual([])
    })

    // A plural entry that omits a category its own language selects would be
    // served the `other` form for that category — the exact bug this layer
    // exists to prevent, and invisible to anyone who doesn't read the language.
    it('covers every plural category its language selects', () => {
      const incomplete: string[] = []
      const categories = categoriesOf(locale)
      for (const key of KEYS) {
        const message = catalog[key]
        if (typeof message === 'string') continue
        const missing = categories.filter((c) => !(c in message))
        if (missing.length > 0) incomplete.push(`${key}: missing [${missing}]`)
      }
      expect(incomplete).toEqual([])
    })

    // Catches an entry left as a copy of the English while the rest of the file
    // was translated. Keys whose copy is legitimately identical across
    // languages (brand names, "iCal", "RSS", a bare URL placeholder) are listed
    // explicitly so the check can stay strict about everything else.
    it('is actually translated', () => {
      if (locale === 'en') return
      const SHARED = new Set<MessageKey>([
        'login.handlePlaceholder',
        'venue.linkPlaceholder',
        'calendar.ical',
        'calendar.rss',
        'venue.linkLabel',
        'filters.kind.artist',
        // A product name, left as it is written everywhere.
        'calendar.googleCalendar',
        // Swedish spells the preposition exactly as English does.
        'publisher.via',
        // "Lineup" is the ordinary German word for a bill of performers; the
        // native alternatives ("Besetzung") read as theatre casting.
        'event.lineup',
      ])
      const untranslated = KEYS.filter((key) => {
        if (SHARED.has(key)) return false
        const source = en[key]
        const target = catalog[key]
        if (typeof source !== 'string' || typeof target !== 'string') {
          return false
        }
        return source === target
      })
      expect(untranslated).toEqual([])
    })
  })
})

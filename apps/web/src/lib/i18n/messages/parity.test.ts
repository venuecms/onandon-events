// The catalog invariants the type system cannot state. `LocaleCatalog` already
// guarantees every locale has every key and keeps plural keys plural; what it
// cannot see is what is *inside* a translated string, or which plural
// categories a language actually uses.
import { describe, expect, it } from 'vitest'
import { CATALOGS, en } from './index'
import { SUPPORTED_LOCALES } from '../locales'
import type { Locale } from '../locales'
import type { AnyCatalog, MessageKey } from './index'
import type { Message } from '../message'

const KEYS = Object.keys(en) as MessageKey[]

// The placeholder names in one string.
function placeholdersIn(form: string): string[] {
  return [...form.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)]
    .map((match) => match[1])
    .sort()
}

// The placeholder names in a message, across every plural form it has.
function placeholdersOf(message: Message): Set<string> {
  const forms = typeof message === 'string' ? [message] : Object.values(message)
  const names = new Set<string>()
  for (const form of forms) {
    for (const name of placeholdersIn(form)) names.add(name)
  }
  return names
}

/**
 * Every plural form of a message by its category, or the one unnamed form of a
 * plain string. `Object.entries` rather than a category list, so the check
 * below sees whatever forms the catalog wrote.
 */
function formsOf(message: Message): Array<[string, string]> {
  return typeof message === 'string' ? [['', message]] : Object.entries(message)
}

/**
 * The English form a translated form is held to: its own category where
 * English has one, `other` otherwise — which is what Slovak's `few`/`many` are,
 * further splits of the plural English writes as `other`.
 *
 * Per-category because English itself varies between forms on purpose: the
 * map's coverage sentences spell the number as a word in the singular and
 * carry `{count}` only in the plural.
 */
function englishForm(message: Message, category: string): string {
  if (typeof message === 'string') return message
  const forms: Partial<Record<string, string>> = message
  return forms[category] ?? message.other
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

    // Per *form*, not across the union: the union check below cannot see one
    // form that dropped its `{count}`, since the others still carry the name
    // — while Slovak's `few` renders with no number in it.
    it('interpolates the same placeholders in every plural form', () => {
      const mismatched: string[] = []
      for (const key of KEYS) {
        for (const [category, form] of formsOf(catalog[key])) {
          const expected = placeholdersIn(englishForm(en[key], category)).join(
            ',',
          )
          const actual = placeholdersIn(form).join(',')
          if (actual !== expected) {
            mismatched.push(
              `${key}${category ? `.${category}` : ''}: expected [${expected}], got [${actual}]`,
            )
          }
        }
      }
      expect(mismatched).toEqual([])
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

    // An entry omitting a category its language selects falls back to `other`
    // — invisible to anyone who doesn't read the language.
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

    // Catches an entry left as a copy of the English. Keys legitimately
    // identical across languages are listed explicitly, so the check can stay
    // strict about everything else.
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

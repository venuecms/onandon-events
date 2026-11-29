import { describe, expect, it } from 'vitest'
import { CATALOGS, en } from './index'
import { SUPPORTED_LOCALES } from '../locales'
import type { Locale } from '../locales'
import type { AnyCatalog, MessageKey } from './index'
import type { Message } from '../message'

const KEYS = Object.keys(en) as MessageKey[]

function placeholdersIn(form: string): string[] {
  return [...form.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)]
    .map((match) => match[1])
    .sort()
}

function placeholdersOf(message: Message): Set<string> {
  const forms = typeof message === 'string' ? [message] : Object.values(message)
  const names = new Set<string>()
  for (const form of forms) {
    for (const name of placeholdersIn(form)) names.add(name)
  }
  return names
}

function formsOf(message: Message): Array<[string, string]> {
  return typeof message === 'string' ? [['', message]] : Object.entries(message)
}

function englishForm(message: Message, category: string): string {
  if (typeof message === 'string') return message
  const forms: Partial<Record<string, string>> = message
  return forms[category] ?? message.other
}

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
        // The ordinary German word; "Besetzung" reads as theatre casting.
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

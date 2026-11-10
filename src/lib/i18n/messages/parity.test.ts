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
 * Every plural form of a message, by its category — or the one unnamed form of
 * a plain string.
 *
 * `Object.entries` rather than a category list, because the point of the
 * per-form check below is to look at whatever forms the catalog actually
 * wrote, including ones its language does not select.
 */
function formsOf(message: Message): Array<[string, string]> {
  return typeof message === 'string' ? [['', message]] : Object.entries(message)
}

/**
 * The English form a translated form is held to.
 *
 * Its own category where English has one, and `other` otherwise — which is
 * what Slovak's `few`/`many` and Spanish's `many` are: further splits of the
 * general plural English writes as `other`. `other` is mandatory on every
 * plural entry, so this always finds something.
 *
 * It matters because English itself varies between forms on purpose: the map's
 * coverage sentences read "The one matching event publishes no map
 * coordinates" in the singular, spelling the number as a word, and carry
 * `{count}` only in the plural. A rule demanding every form interpolate the
 * same names would flag that correct copy — and a rule comparing only the
 * union of forms is the hole this is here to close.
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

    // Per *form*, not across the union of them (VEN-1096 review follow-up).
    // The union check below cannot see a single form that dropped its
    // `{count}`: the other forms still carry the name, so the message's
    // placeholder set is unchanged and the suite stays green — while Slovak's
    // `few`, the form 2, 3 and 4 select, renders with no number in it. Every
    // form of one message interpolates the same names by construction, since
    // one call site supplies the params for all of them.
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

// Turning a catalog entry into the string that goes on the page: plural
// selection, then `{placeholder}` substitution.
//
// Deliberately not an ICU message-format parser. The whole grammar this app
// needs is "pick a form by count, then fill in names", which `Intl.PluralRules`
// already does for every language here — including Slovak's one/few/many
// split. No message in messages/ wants nested selects or embedded formats.

import { intlTag } from './locales'
import type { Locale } from './locales'
import type { Message, PluralMessage } from './message'

// Construction dominates the cost of a selection, and a feed render asks for
// the same locale's rules once per card. Built from `intlTag` like every other
// Intl call here: a locale added later may be one whose region changes the
// rules — `pt` and `pt-PT` disagree at n=0.
const pluralRules = new Map<Locale, Intl.PluralRules>()

function rulesFor(locale: Locale): Intl.PluralRules {
  const cached = pluralRules.get(locale)
  if (cached) return cached
  const rules = new Intl.PluralRules(intlTag(locale))
  pluralRules.set(locale, rules)
  return rules
}

/**
 * The form of a count-varying message to use for `count` in `locale`.
 *
 * Falls back to `other` for a category the catalog doesn't spell out, which is
 * normal rather than an error: `other` is the only mandatory form.
 */
export function selectPlural(
  locale: Locale,
  message: PluralMessage,
  count: number,
): string {
  // A non-finite count makes Intl throw on some runtimes and select nonsense
  // on others.
  if (!Number.isFinite(count)) return message.other
  return message[rulesFor(locale).select(count)] ?? message.other
}

// Letters and digits only, so prose containing a brace is left alone rather
// than read as a malformed placeholder.
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

/**
 * Substitute `{name}` for the matching param.
 *
 * An unknown name is left in place verbatim: `{venue}` on the page is a bug
 * report, where `undefined` reads like a data problem.
 */
export function interpolate(
  locale: Locale,
  template: string,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  if (params === undefined) return template
  return template.replace(PLACEHOLDER, (match, name: string) => {
    // Indexed access is typed as always-present but is not: `params` is keyed
    // by the placeholders of the *English* message, so a translation with a
    // name English doesn't have reads a missing key here.
    const values: Partial<Record<string, string | number>> = params
    const value = values[name]
    if (value === undefined) return match
    // Numbers go through Intl — `String(n)` prints 12345 where a German or
    // Swedish reader expects "12.345" / "12 345". A string param carries a
    // record value or an already-formatted label like "24+", so it passes
    // through untouched.
    return typeof value === 'number' ? formatNumber(locale, value) : value
  })
}

const numberFormats = new Map<Locale, Intl.NumberFormat>()

/**
 * One number, grouped for the locale.
 *
 * Exported because `interpolate` is not the only place a number reaches a
 * sentence: the events listing builds "24+" and the map's scope note passes a
 * count it also prints, and both hand `translate` a string.
 */
export function formatNumber(locale: Locale, value: number): string {
  // Intl renders these as "NaN" and "∞", neither of which belongs in a
  // sentence.
  if (!Number.isFinite(value)) return String(value)
  const cached = numberFormats.get(locale)
  if (cached) return cached.format(value)
  const format = new Intl.NumberFormat(intlTag(locale))
  numberFormats.set(locale, format)
  return format.format(value)
}

/**
 * Format a catalog entry: select by `count` when it is count-varying, then
 * interpolate.
 */
export function formatMessage(
  locale: Locale,
  message: Message,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  if (typeof message === 'string') return interpolate(locale, message, params)
  // `translate`'s types require `count` on every count-varying key, so this
  // covers a catalog that declared plural forms for a key English spells as a
  // plain string — not a caller.
  const count = params?.count
  const selected = selectPlural(
    locale,
    message,
    typeof count === 'number' ? count : Number(count),
  )
  return interpolate(locale, selected, params)
}

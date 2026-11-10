// Turning a catalog entry into the string that goes on the page: plural
// selection, then `{placeholder}` substitution.
//
// Deliberately not an ICU message-format parser. The whole grammar this app
// needs is "pick a form by count, then fill in names", which `Intl.PluralRules`
// already does correctly for every language here — including Slovak's
// one/few/many split, which is the case a hand-rolled `n === 1 ? a : b` gets
// wrong. Nested selects and embedded formats would need a real parser; no
// message in messages/ wants one, and a catalog is a worse place to put
// branching logic than the component is.

import { intlTag } from './locales'
import type { Locale } from './locales'
import type { Message, PluralMessage } from './message'

// `Intl.PluralRules` construction dominates the cost of a selection, and a
// feed render asks for the same locale's rules once per card. Keyed by locale
// alone because every call uses the default (cardinal) options.
//
// Built from `intlTag`, like every other Intl call in this layer: the catalog
// names English `en` while its conventions are `en-GB`, and a locale added
// later may well be one whose region changes the rules — `pt` and `pt-PT`
// disagree at n=0. Harmless for the five shipped today, wrong silently for
// the sixth.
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
 * the normal case rather than an error: `other` is the only mandatory form, so
 * a Swedish catalog listing `one`/`other` answers correctly for every count
 * even though CLDR could name categories it never uses.
 */
export function selectPlural(
  locale: Locale,
  message: PluralMessage,
  count: number,
): string {
  // A non-finite count would make Intl throw on some runtimes and select
  // nonsense on others; `other` is the honest answer for "no usable number".
  if (!Number.isFinite(count)) return message.other
  return message[rulesFor(locale).select(count)] ?? message.other
}

// `{name}` where the name is a placeholder identifier: letters and digits
// only, so prose containing a brace — a time range, a snippet of code in help
// copy — is left alone rather than being read as a malformed placeholder.
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

/**
 * Substitute `{name}` for the matching param.
 *
 * An unknown name is left in place verbatim. `translate`'s types make that
 * unreachable from a call site, so it can only come from a catalog typo in a
 * language nobody on the team reads — and `{venue}` visible on the page is a
 * bug report, where the `undefined` that interpolating a missing value would
 * print reads like a data problem and sends the next person to the store.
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
    // Numbers go through Intl, strings through verbatim (VEN-1096). `String(n)`
    // prints 12345 everywhere, where a German or Swedish reader expects
    // "12.345" / "12 345" — and the index total on the events listing is
    // exactly a five-digit number. This is the one place every interpolated
    // number passes through, so it is the one place that has to know.
    //
    // A string param is never reformatted: it carries a record value or an
    // already-formatted label like "24+", neither of which is a number to
    // group.
    return typeof value === 'number' ? formatNumber(locale, value) : value
  })
}

// `Intl.NumberFormat` construction is as costly as the format itself and the
// feed asks for the same locale's grouping once per card, so the instances are
// cached the way the plural rules above are.
const numberFormats = new Map<Locale, Intl.NumberFormat>()

/**
 * One number, grouped for the locale.
 *
 * Exported because `interpolate` is not the only place a number reaches a
 * sentence: the events listing builds "24+" for an inexact count and the map's
 * scope note passes a count it also prints, and both were handing `translate`
 * a *string* — which `interpolate` leaves verbatim by design, so the grouping
 * was skipped for exactly the five-digit totals that need it.
 */
export function formatNumber(locale: Locale, value: number): string {
  // Not finite: `Intl` renders NaN as "NaN" and Infinity as "∞", and neither
  // is a thing to print in a sentence. The raw form is no better but it is at
  // least what every other language in this app would have shown.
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
  // Reached only through `translate`, whose types require `count` on every
  // count-varying key — so the fallback covers a catalog that declared plural
  // forms for a key the English one spells as a plain string, not a caller.
  const count = params?.count
  const selected = selectPlural(
    locale,
    message,
    typeof count === 'number' ? count : Number(count),
  )
  return interpolate(locale, selected, params)
}

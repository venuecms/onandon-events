// Deliberately not an ICU parser: plural selection plus `{name}` substitution
// is the whole grammar the catalogs use.

import { intlTag } from './locales'
import type { Locale } from './locales'
import type { Message, PluralMessage } from './message'

// Cached: construction dominates the cost, and a feed asks once per card.
const pluralRules = new Map<Locale, Intl.PluralRules>()

function rulesFor(locale: Locale): Intl.PluralRules {
  const cached = pluralRules.get(locale)
  if (cached) return cached
  const rules = new Intl.PluralRules(intlTag(locale))
  pluralRules.set(locale, rules)
  return rules
}

export function selectPlural(
  locale: Locale,
  message: PluralMessage,
  count: number,
): string {
  // A non-finite count makes Intl throw on some runtimes.
  if (!Number.isFinite(count)) return message.other
  return message[rulesFor(locale).select(count)] ?? message.other
}

// Letters and digits only, so prose containing a brace is left alone.
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

/** An unknown name is left verbatim: `{venue}` on the page is a bug report, `undefined` isn't. */
export function interpolate(
  locale: Locale,
  template: string,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  if (params === undefined) return template
  return template.replace(PLACEHOLDER, (match, name: string) => {
    // `params` is keyed by the English placeholders, so a translation's extra name can miss.
    const values: Partial<Record<string, string | number>> = params
    const value = values[name]
    if (value === undefined) return match
    return typeof value === 'number' ? formatNumber(locale, value) : value
  })
}

const numberFormats = new Map<Locale, Intl.NumberFormat>()

export function formatNumber(locale: Locale, value: number): string {
  // Intl renders "NaN" and "∞", neither of which belongs in a sentence.
  if (!Number.isFinite(value)) return String(value)
  const cached = numberFormats.get(locale)
  if (cached) return cached.format(value)
  const format = new Intl.NumberFormat(intlTag(locale))
  numberFormats.set(locale, format)
  return format.format(value)
}

export function formatMessage(
  locale: Locale,
  message: Message,
  params: Readonly<Record<string, string | number>> | undefined,
): string {
  if (typeof message === 'string') return interpolate(locale, message, params)
  // Only reachable for a catalog that made an English plain string plural.
  const count = params?.count
  const selected = selectPlural(
    locale,
    message,
    typeof count === 'number' ? count : Number(count),
  )
  return interpolate(locale, selected, params)
}

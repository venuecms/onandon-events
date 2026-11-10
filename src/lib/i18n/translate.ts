// The one way a message key becomes a string. Everything above this — the
// React hook, the components — goes through `translate`.

import { formatMessage } from './format'
import { DEFAULT_LOCALE } from './locales'
import { CATALOGS, en } from './messages'
import type { Locale } from './locales'
import type { MessageKey } from './messages'
import type { ParamsArg } from './message'

/** The params a given key needs, as a tuple — empty for a key with none. */
export type TranslateArgs<K extends MessageKey> = ParamsArg<(typeof en)[K]>

/**
 * A bound translator: the shape components receive, so a call site names the
 * key and its params and never the locale.
 */
export type Translator = <K extends MessageKey>(
  key: K,
  ...args: TranslateArgs<K>
) => string

/**
 * Look up `key` in `locale` and format it.
 *
 * Falls back to the English entry for a key the locale somehow lacks. The
 * catalog types make that unreachable for the five languages in the repo, so
 * this is a runtime belt rather than a routine path — but it is the difference
 * between a missing string and a blank space on the page, and the key itself is
 * a worse thing to render than English copy.
 */
export function translate<K extends MessageKey>(
  locale: Locale,
  key: K,
  ...args: TranslateArgs<K>
): string {
  const message = CATALOGS[locale][key] ?? en[key]
  // `args` is a tuple whose shape depends on `K`, which no signature can also
  // express as a value the body reads generically. Narrowed to exactly what
  // `formatMessage` accepts rather than widened to `any`: every params object
  // this can receive is a record of strings and numbers by construction.
  const params = args[0] as
    Readonly<Record<string, string | number>> | undefined
  return formatMessage(locale, message, params)
}

/** `translate` with the locale already applied. */
export function translatorFor(locale: Locale): Translator {
  return (key, ...args) => translate(locale, key, ...args)
}

/** The English translator, for code that has no viewer to read a locale from. */
export const defaultTranslator: Translator = translatorFor(DEFAULT_LOCALE)

// The one way a message key becomes a string. Everything above this — the
// React hook, the components — goes through `translate`.

import { formatMessage } from './format'
import { DEFAULT_LOCALE } from './locales'
import { CATALOGS, en } from './messages'
import type { Locale } from './locales'
import type { MessageKey } from './messages'
import type { Message, ParamsArg } from './message'

/** The params a given key needs, as a tuple — empty for a key with none. */
export type TranslateArgs<TKey extends MessageKey> = ParamsArg<
  (typeof en)[TKey]
>

/**
 * A bound translator: the shape components receive, so a call site names the
 * key and its params and never the locale.
 */
export type Translator = <TKey extends MessageKey>(
  key: TKey,
  ...args: TranslateArgs<TKey>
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
export function translate<TKey extends MessageKey>(
  locale: Locale,
  key: TKey,
  ...args: TranslateArgs<TKey>
): string {
  // Typed as partial on purpose, which is also what makes the `??` below
  // meaningful rather than dead: the catalog types guarantee the key is there,
  // but this is the belt for a catalog that ever stops being hand-written TS.
  const catalog: Partial<Record<MessageKey, Message>> = CATALOGS[locale]
  const english: Partial<Record<MessageKey, Message>> = en
  const message = catalog[key] ?? english[key]
  // A key in *neither* catalog. Unreachable through the types, but reachable
  // through a key that was only ever a string at runtime — a stale cached
  // payload carrying a `titleKey` this build has since renamed, say. Returning
  // the key beats what the previous version did, which was hand `undefined` to
  // `formatMessage` and throw `reading 'other'` out of a render: a key visible
  // on the page is a bug report, where a blank page or a crashed boundary
  // sends the next person looking in the wrong place entirely.
  if (message === undefined) return key
  // `args` is a tuple whose shape depends on `TKey`, which no signature can also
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

// The one way a message key becomes a string. Everything above this — the
// React hook, the components — goes through `translate`.

import { formatMessage } from './format'
import { DEFAULT_LOCALE } from './locales'
import { CATALOGS, en } from './messages'
import type { Locale } from './locales'
import type { AnyCatalog, MessageKey, PlainMessageKey } from './messages'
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
 * A catalog's *own* entry for a key, or undefined.
 *
 * `Object.hasOwn` and not `in`, for the reason isLoginErrorCode gives: `in`
 * finds inherited members too, so it would admit exactly the names this is
 * here to exclude.
 */
function own(catalog: AnyCatalog, key: MessageKey): Message | undefined {
  return Object.hasOwn(catalog, key)
    ? (catalog as Partial<Record<MessageKey, Message>>)[key]
    : undefined
}

/**
 * Whether a string that arrived as *data* is a key this build can translate on
 * its own — a starter pack's `titleKey`, a stored `labelKey`.
 *
 * Plain keys only: a key known at runtime cannot be handed the params an
 * interpolating message needs, and a message that grew a placeholder since the
 * payload was written would otherwise render its `{name}` verbatim. The
 * placeholder test is the catalog's own grammar — `{…}` in the source string —
 * and a plural message is excluded by being an object rather than a string.
 *
 * `Object.hasOwn`, not `in`, for the reason `own` below gives.
 */
export function isPlainMessageKey(value: string): value is PlainMessageKey {
  if (!Object.hasOwn(en, value)) return false
  const message = (en as Partial<Record<string, Message>>)[value]
  return typeof message === 'string' && !message.includes('{')
}

/**
 * Look up `key` in `locale` and format it.
 *
 * Falls back to the English entry for a key the locale lacks — unreachable
 * through the types, but the difference between English copy and a blank space
 * if a catalog ever stops being hand-written TS.
 */
export function translate<TKey extends MessageKey>(
  locale: Locale,
  key: TKey,
  ...args: TranslateArgs<TKey>
): string {
  // Read through `own`, not by indexing: the catalogs are plain object
  // literals, so `catalog['__proto__']` is `Object.prototype` and sails past
  // the guard below into `formatMessage`. Keys travel through data here (a
  // cached `titleKey`, a stored `labelKey`), so a key-shaped member name is
  // reachable without anyone writing one.
  const message = own(CATALOGS[locale], key) ?? own(en, key)
  // A key in neither catalog — reachable through a stale cached payload
  // carrying a `titleKey` this build has renamed. `String(key)` because the
  // argument can be missing too: `t(undefined)` would otherwise render blank,
  // and a key on the page is a bug report.
  if (message === undefined) return String(key)
  // `args` is a tuple whose shape depends on `TKey`, which no signature can
  // also express as a value the body reads generically. Every params object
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

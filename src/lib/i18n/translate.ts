// The one way a message key becomes a string. Everything above this — the
// React hook, the components — goes through `translate`.

import { formatMessage } from './format'
import { DEFAULT_LOCALE } from './locales'
import { CATALOGS, en } from './messages'
import type { Locale } from './locales'
import type { AnyCatalog, MessageKey } from './messages'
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
  //
  // Read through `own`, not by indexing. The catalogs are plain object
  // literals, so `catalog['__proto__']` is `Object.prototype` and
  // `catalog['toString']` a function — neither `undefined`, so both sailed
  // past the guard below and into `formatMessage`, which read them as plural
  // messages and returned `undefined` out of a render. Keys travel through
  // data here (a cached `titleKey`, a stored `labelKey`), so a key-shaped
  // member name is reachable without anyone writing one. `isLoginErrorCode`
  // guards the same shape the same way.
  const message = own(CATALOGS[locale], key) ?? own(en, key)
  // A key in *neither* catalog. Unreachable through the types, but reachable
  // through a key that was only ever a string at runtime — a stale cached
  // payload carrying a `titleKey` this build has since renamed, say. Returning
  // the key beats what an earlier version did, which was hand `undefined` to
  // `formatMessage` and throw `reading 'other'` out of a render: a key visible
  // on the page is a bug report, where a blank page or a crashed boundary
  // sends the next person looking in the wrong place entirely.
  //
  // `String(key)` and not `key`, because the *argument* can be missing too and
  // not only unrecognized: a payload with no `titleKey` at all reaches
  // `t(pack.titleKey)` as `t(undefined)`, and returning that bare would render
  // the blank this branch exists to avoid. "undefined" on the page is ugly and
  // unmistakable, which is the whole point.
  if (message === undefined) return String(key)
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

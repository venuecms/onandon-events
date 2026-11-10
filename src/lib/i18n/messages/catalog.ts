// What "a complete translation" means, as a type. Kept apart from `index.ts`
// so each locale file can import the shape without importing its siblings.

import type { en } from './en'
import type { Message, ParamNames, PluralMessage } from '../message'

/** Every message key the app can ask for. */
export type MessageKey = keyof typeof en

/**
 * The keys whose messages interpolate nothing — so `t(key)` type-checks for a
 * key only known at runtime.
 *
 * `translate` derives its params from the key it is given, so a value typed as
 * the whole of `MessageKey` demands the union of every placeholder in the
 * catalog — useless for a model that stores a key to render later, like the
 * nav rows' `labelKey`. Narrowing those here makes a stored key that later
 * grows a placeholder a compile error rather than a `{count}` on screen.
 */
export type PlainMessageKey = {
  [K in MessageKey]: [ParamNames<(typeof en)[K]>] extends [never] ? K : never
}[MessageKey]

/** The English entry for a key — the literal type the param types read. */
export type SourceMessage<TKey extends MessageKey> = (typeof en)[TKey]

/**
 * A translation of the English catalog.
 *
 * Keys are mapped from `en` rather than declared, so a key added to or removed
 * from English breaks every locale that hasn't followed.
 *
 * The conditional keeps a plural key plural in both directions: where English
 * varies by count a translation must too, and a plain English string cannot be
 * given plural forms whose `count` no call site passes.
 */
export type LocaleCatalog = {
  readonly [K in MessageKey]: (typeof en)[K] extends string
    ? string
    : PluralMessage
}

/** A catalog read generically, for the lookup in `translate`. */
export type AnyCatalog = Readonly<Record<MessageKey, Message>>

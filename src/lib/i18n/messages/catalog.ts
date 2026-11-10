// What "a complete translation" means, as a type. Kept apart from `index.ts`
// so each locale file can import the shape without importing its siblings.

import { en } from './en'
import type { Message, PluralMessage } from '../message'

/** Every message key the app can ask for. */
export type MessageKey = keyof typeof en

/** The English entry for a key — the literal type the param types read. */
export type SourceMessage<K extends MessageKey> = (typeof en)[K]

/**
 * A translation of the English catalog.
 *
 * Keys are mapped from `en` rather than declared, so a key added to or removed
 * from English breaks every locale that hasn't followed — which is the whole
 * point of having this type.
 *
 * The conditional is what keeps a plural key plural: where English varies by
 * count, a translation must supply a `PluralMessage` too, so no language can
 * be left answering one form for every number. The reverse also holds — a
 * plain English string cannot be given plural forms, which would be a message
 * whose `count` no call site passes.
 */
export type LocaleCatalog = {
  readonly [K in MessageKey]: (typeof en)[K] extends string
    ? string
    : PluralMessage
}

/** A catalog read generically, for the lookup in `translate`. */
export type AnyCatalog = Readonly<Record<MessageKey, Message>>

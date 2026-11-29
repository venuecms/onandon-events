import type { en } from './en'
import type { Message, ParamNames, PluralMessage } from '../message'

export type MessageKey = keyof typeof en

/** Keys whose messages interpolate nothing, so a key only known at runtime can be passed to `t(key)`. */
export type PlainMessageKey = {
  [K in MessageKey]: [ParamNames<(typeof en)[K]>] extends [never] ? K : never
}[MessageKey]

export type SourceMessage<TKey extends MessageKey> = (typeof en)[TKey]

/**
 * Keys mapped from `en`, so a key added or removed in English breaks every
 * locale; a plural key must stay plural in both directions.
 */
export type LocaleCatalog = {
  readonly [K in MessageKey]: (typeof en)[K] extends string
    ? string
    : PluralMessage
}

export type AnyCatalog = Readonly<Record<MessageKey, Message>>

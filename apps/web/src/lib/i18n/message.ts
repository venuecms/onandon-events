/** One string per CLDR plural category; only `other` is mandatory. */
export type PluralMessage = { readonly other: string } & Partial<
  Readonly<Record<Intl.LDMLPluralRule, string>>
>

export type Message = string | PluralMessage

/** The `{placeholder}` names in a message; a renamed placeholder breaks every call site. */
export type Placeholders<TText extends string> =
  TText extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Placeholders<Rest>
    : never

/** A message's placeholders, plus `count` when it is plural — selection reads it even when unprinted. */
export type ParamNames<TMessage extends Message> = TMessage extends string
  ? Placeholders<TMessage>
  : 'count' | Placeholders<Extract<TMessage[keyof TMessage], string>>

export type ParamValues<TNames extends string> = {
  readonly [Name in TNames]: Name extends 'count' ? number : string | number
}

/** A tuple, not an optional param, so `t('nav.saved', {})` is an error too. */
export type ParamsArg<TMessage extends Message> = [
  ParamNames<TMessage>,
] extends [never]
  ? []
  : [params: ParamValues<ParamNames<TMessage>>]

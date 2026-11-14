// What a catalog entry is allowed to be, and what params it therefore needs.
// Kept apart from the catalogs so `messages/en.ts` can be the single source of
// both the keys and their placeholder types.

/**
 * A count-varying message, one string per CLDR plural category.
 *
 * Only `other` is mandatory, because the categories a language uses are a
 * property of the language: English, Swedish, German and Spanish need
 * `one`/`other`, Slovak needs `one`/`few`/`many`/`other` (1 / 2–4 / fractions
 * / the rest). `selectPlural` falls back to `other` for any category a catalog
 * left out.
 */
export type PluralMessage = { readonly other: string } & Partial<
  Readonly<Record<Intl.LDMLPluralRule, string>>
>

export type Message = string | PluralMessage

/**
 * The `{placeholder}` names inside a message, as a union of string literals.
 *
 * Recurses once per placeholder, not once per character: `${string}` matches
 * lazily up to the first `{`, so the tail is re-matched for the next one. This
 * is what makes a renamed placeholder a compile error at every call site
 * instead of a literal `{city}` on the page.
 */
export type Placeholders<TText extends string> =
  TText extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Placeholders<Rest>
    : never

/**
 * The params a message needs: its placeholders, plus `count` when it is
 * count-varying — plural selection reads `count` whether or not the chosen
 * form prints it.
 */
export type ParamNames<TMessage extends Message> = TMessage extends string
  ? Placeholders<TMessage>
  : 'count' | Placeholders<Extract<TMessage[keyof TMessage], string>>

/**
 * Placeholder names to the values they accept. Everything takes a number too,
 * so callers can pass a count through without stringifying it first.
 */
export type ParamValues<TNames extends string> = {
  readonly [Name in TNames]: Name extends 'count' ? number : string | number
}

/**
 * The trailing argument list of a translate call: absent for a message with no
 * placeholders, required for one with them. A tuple rather than an optional
 * object param so `t('nav.saved', {})` is also an error, which is what keeps
 * the catalog and its call sites from drifting.
 */
export type ParamsArg<TMessage extends Message> = [
  ParamNames<TMessage>,
] extends [never]
  ? []
  : [params: ParamValues<ParamNames<TMessage>>]

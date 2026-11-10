// What a catalog entry is allowed to be, and what params it therefore needs.
// Kept apart from the catalogs themselves so `messages/en.ts` can be the single
// source of both the keys and their placeholder types without importing the
// formatter that consumes them.

/**
 * A count-varying message, one string per CLDR plural category.
 *
 * `other` is mandatory and the rest are optional because the categories a
 * language actually uses are a property of the language, not of the message:
 * English needs `one`/`other`, Swedish and German and Spanish the same, and
 * Slovak needs `one`/`few`/`many`/`other` (1 / 2–4 / fractions / the rest).
 * Demanding every category everywhere would make four of them dead copy in
 * four languages; demanding only `other` means a catalog can spell out exactly
 * the forms its language distinguishes, and `selectPlural` falls back to
 * `other` for any category the catalog left out.
 */
export type PluralMessage = { readonly other: string } & Partial<
  Readonly<Record<Intl.LDMLPluralRule, string>>
>

export type Message = string | PluralMessage

/**
 * The `{placeholder}` names inside a message, as a union of string literals.
 *
 * Recurses once per placeholder (not once per character): `${string}` matches
 * lazily up to the first `{`, so the tail is re-matched for the next one. This
 * is what makes `translate` able to demand exactly the params a message
 * interpolates — a renamed placeholder becomes a compile error at every call
 * site instead of a literal `{city}` rendered on the page.
 */
export type Placeholders<TText extends string> =
  TText extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Placeholders<Rest>
    : never

/**
 * The params a message needs: its placeholders, plus `count` when it is
 * count-varying (plural selection reads `count` whether or not the chosen
 * form happens to print it — "Following" has no `{count}` in it but still
 * needs the number to know it is the plural form).
 */
export type ParamNames<TMessage extends Message> = TMessage extends string
  ? Placeholders<TMessage>
  : 'count' | Placeholders<Extract<TMessage[keyof TMessage], string>>

/**
 * Placeholder names to the values they accept. `count` is a number because
 * `Intl.PluralRules` selects on one; everything else takes a number too, so
 * callers can pass a count through without stringifying it first.
 */
export type ParamValues<TNames extends string> = {
  readonly [Name in TNames]: Name extends 'count' ? number : string | number
}

/**
 * The trailing argument list of a translate call: absent entirely for a
 * message with no placeholders, required for one with them. A tuple rather
 * than an optional object param so `t('nav.saved', {})` — params offered to a
 * message that has none — is also an error, which is what keeps the catalog
 * and its call sites from drifting quietly.
 */
export type ParamsArg<TMessage extends Message> = [
  ParamNames<TMessage>,
] extends [never]
  ? []
  : [params: ParamValues<ParamNames<TMessage>>]

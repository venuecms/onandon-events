// The languages the site ships copy for (VEN-1096). The list is the contract:
// every catalog in messages/ is keyed by this union, so adding a locale here is
// a type error until its catalog exists, and dropping one cannot leave a
// half-wired language behind in the picker.
//
// `en` leads because it is the fallback as well as a choice — see DEFAULT_LOCALE.
export const SUPPORTED_LOCALES = ['en', 'sv', 'de', 'es', 'sk'] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

// What an unrecognized Accept-Language, a tampered cookie, or a missing message
// resolves to. English rather than "nothing": a page with no copy at all is
// worse than a page in the wrong language.
export const DEFAULT_LOCALE: Locale = 'en'

// Each language named in itself, which is what a language picker has to show:
// a viewer who has landed on the wrong language cannot read "German" to find
// their way out of it, but can read "Deutsch".
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  sv: 'Svenska',
  de: 'Deutsch',
  es: 'Español',
  sk: 'Slovenčina',
}

// The BCP-47 tag each locale is *formatted* with, which is not always the tag
// it is named by (VEN-1096).
//
// Only `en` differs, and it matters: bare `en` resolves to US conventions, so
// `Intl.DateTimeFormat('en', …)` writes "Saturday, July 4, 2026" where this
// app has always printed "SATURDAY 4 JULY 2026". Day-month order is what the
// Riso-Style frames set and what the other four languages here use anyway, so
// en-GB is the English this site speaks. Picking it here rather than at each
// call site keeps the choice in one place and out of the formatters.
//
// Region-neutral for the rest on purpose: `de` covers Germany, Austria and
// Switzerland, whose date order agrees, and inventing `de-DE` would claim a
// country the viewer never named.
const INTL_TAGS: Record<Locale, string> = {
  en: 'en-GB',
  sv: 'sv',
  de: 'de',
  es: 'es',
  sk: 'sk',
}

/** The tag to hand `Intl` for a locale. */
export function intlTag(locale: Locale): string {
  return INTL_TAGS[locale]
}

// The guard every untrusted locale string goes through: the cookie (which a
// viewer can edit), the Accept-Language header, and the picker's own value on
// its way back from the DOM.
export function isLocale(value: string | null | undefined): value is Locale {
  return (
    value !== null &&
    value !== undefined &&
    (SUPPORTED_LOCALES as ReadonlyArray<string>).includes(value)
  )
}

// The languages the site ships copy for. The list is the contract: every
// catalog in messages/ is keyed by this union, so adding a locale here is a
// type error until its catalog exists.
export const SUPPORTED_LOCALES = ['en', 'sv', 'de', 'es', 'sk'] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

// What an unrecognized Accept-Language, a tampered cookie or a missing message
// resolves to.
export const DEFAULT_LOCALE: Locale = 'en'

// Each language named in itself: a viewer who landed on the wrong one cannot
// read "German" to find their way out, but can read "Deutsch".
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  sv: 'Svenska',
  de: 'Deutsch',
  es: 'Español',
  sk: 'Slovenčina',
}

// The BCP-47 tag each locale is *formatted* with, which is not always the tag
// it is named by.
//
// Only `en` differs: bare `en` resolves to US conventions, so
// `Intl.DateTimeFormat('en', …)` writes "Saturday, July 4, 2026" where the
// frames print "SATURDAY 4 JULY 2026". The rest stay region-neutral — `de`
// covers Germany, Austria and Switzerland, whose date order agrees.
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

// The guard every untrusted locale string goes through: the cookie, the
// Accept-Language header, and the picker's value coming back from the DOM.
export function isLocale(value: string | null | undefined): value is Locale {
  return (
    value !== null &&
    value !== undefined &&
    (SUPPORTED_LOCALES as ReadonlyArray<string>).includes(value)
  )
}

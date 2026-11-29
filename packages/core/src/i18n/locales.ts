// Every catalog in messages/ is keyed by this union.
export const SUPPORTED_LOCALES = ['en', 'sv', 'de', 'es', 'sk'] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'en'

export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  sv: 'Svenska',
  de: 'Deutsch',
  es: 'Español',
  sk: 'Slovenčina',
}

// Bare `en` formats with US conventions; the frames want "SATURDAY 4 JULY 2026".
const INTL_TAGS: Record<Locale, string> = {
  en: 'en-GB',
  sv: 'sv',
  de: 'de',
  es: 'es',
  sk: 'sk',
}

export function intlTag(locale: Locale): string {
  return INTL_TAGS[locale]
}

export function isLocale(value: string | null | undefined): value is Locale {
  return (
    value !== null &&
    value !== undefined &&
    (SUPPORTED_LOCALES as ReadonlyArray<string>).includes(value)
  )
}

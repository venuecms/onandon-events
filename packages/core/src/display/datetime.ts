import { intlTag } from '../i18n/locales.ts'
import type { Locale } from '../i18n/locales.ts'

// Web callers render with 'UTC' during SSR and the first client render, then
// the viewer's zone after mount, so hydration output matches.

const formatterCache = new Map<string, Intl.DateTimeFormat>()

// Pinned: dayKey reverses this fixed `dd/mm/yyyy` into ISO.
const KEY_TAG = 'en-GB'

function cachedFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
  cacheKey: string,
): Intl.DateTimeFormat {
  // The locale must be in the key, or the first language cached answers for all.
  const key = `${cacheKey}|${locale}|${timeZone ?? 'local'}`
  let fmt = formatterCache.get(key)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { ...options, timeZone })
    formatterCache.set(key, fmt)
  }
  return fmt
}

export function parseDate(iso: string | undefined): Date | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

// `toUpperCase`, not `toLocaleUpperCase`, which throws on some tags Intl accepts.
export function formatDateLine(
  locale: Locale,
  iso: string | undefined,
  timeZone?: string,
): string | null {
  return formatDateTitle(locale, iso, timeZone)?.toUpperCase() ?? null
}

export function formatDateTitle(
  locale: Locale,
  iso: string | undefined,
  timeZone?: string,
): string | null {
  const d = parseDate(iso)
  if (!d) return null
  return (
    cachedFormatter(
      intlTag(locale),
      { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
      timeZone,
      'dateline',
    )
      .format(d)
      // en-GB writes "Saturday, 4 July 2026" and the frames print no comma.
      .replaceAll(',', '')
  )
}

function formatTime(locale: Locale, d: Date, timeZone?: string): string {
  return cachedFormatter(
    intlTag(locale),
    { hour: '2-digit', minute: '2-digit', hour12: false },
    timeZone,
    'time',
  ).format(d)
}

export function formatClock(
  locale: Locale,
  iso: string | undefined,
  timeZone?: string,
): string | null {
  return formatTimeRange(locale, iso, undefined, timeZone)
}

function formatShortDate(locale: Locale, d: Date, timeZone?: string): string {
  return cachedFormatter(
    intlTag(locale),
    { day: 'numeric', month: 'long' },
    timeZone,
    'shortdate',
  )
    .format(d)
    .toUpperCase()
}

export function formatTimeRange(
  locale: Locale,
  startIso: string | undefined,
  endIso: string | undefined,
  timeZone?: string,
): string | null {
  const start = parseDate(startIso)
  if (!start) return null
  const startLabel = formatTime(locale, start, timeZone)
  const end = parseDate(endIso)
  if (!end) return startLabel
  if (dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${startLabel} – ${formatShortDate(locale, end, timeZone)} ${formatTime(locale, end, timeZone)}`
  }
  return `${startLabel}–${formatTime(locale, end, timeZone)}`
}

export function formatEndTime(
  locale: Locale,
  startIso: string | undefined,
  endIso: string | undefined,
  timeZone?: string,
): string | null {
  const end = parseDate(endIso)
  if (!end) return null
  const start = parseDate(startIso)
  if (start && dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${formatShortDate(locale, end, timeZone)} ${formatTime(locale, end, timeZone)}`
  }
  return formatTime(locale, end, timeZone)
}

export function dayKey(d: Date, timeZone?: string): string {
  return cachedFormatter(
    KEY_TAG,
    { year: 'numeric', month: '2-digit', day: '2-digit' },
    timeZone,
    'daykey',
  )
    .format(d)
    .split('/')
    .reverse()
    .join('-')
}

export function formatAgendaDay(
  locale: Locale,
  d: Date,
  timeZone?: string,
  now?: Date,
): string {
  const weekday = cachedFormatter(
    intlTag(locale),
    { weekday: 'short' },
    timeZone,
    'agendaday',
  )
    .format(d)
    .replace(/\.$/, '')
  // Read off dayKey: a second formatter's split would depend on locale date order.
  const [year, month, day] = dayKey(d, timeZone).split('-')
  // Compared through dayKey: a UTC-keyed comparison is wrong around 1 January.
  const suffix =
    now && year !== dayKey(now, timeZone).slice(0, 4) ? `.${year.slice(2)}` : ''
  return `${weekday} ${Number(day)}.${Number(month)}${suffix}`
}

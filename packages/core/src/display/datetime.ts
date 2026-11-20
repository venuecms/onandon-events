import { intlTag } from '../i18n/locales.ts'
import type { Locale } from '../i18n/locales.ts'

// How an event's dates are printed, wherever they are printed: apps/web's
// frames, the RSS feed and the calendar export all read the same clock. The
// locale is a parameter rather than ambient, which is what lets this sit below
// the message catalogs — nothing here resolves a key.
//
// Web callers render with 'UTC' during SSR and the first client render, then
// the viewer's zone after mount (useViewerTimeZone), so hydration output
// matches.

const formatterCache = new Map<string, Intl.DateTimeFormat>()

// Pinned, not the viewer's locale: dayKey reverses this fixed `dd/mm/yyyy` into
// ISO, and a Swedish or Slovak shape would split one day into two.
const KEY_TAG = 'en-GB'

function cachedFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
  cacheKey: string,
): Intl.DateTimeFormat {
  // The locale belongs in the key, or the first language to render a given
  // shape answers every other language from the cache.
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

// `toUpperCase`, not `toLocaleUpperCase`: a tag Intl accepts but
// `toLocaleUpperCase` does not would throw.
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

// `hour12: false` across every language, because the frames print a 24-hour
// clock. The locale still sets the separator and the digits.
function formatTime(locale: Locale, d: Date, timeZone?: string): string {
  return cachedFormatter(
    intlTag(locale),
    { hour: '2-digit', minute: '2-digit', hour12: false },
    timeZone,
    'time',
  ).format(d)
}

// Delegates to the range formatter so the two cannot diverge.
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
  // An end on a later calendar day gets its date spelled out, so multi-day
  // events don't read as a same-night range.
  if (dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${startLabel} – ${formatShortDate(locale, end, timeZone)} ${formatTime(locale, end, timeZone)}`
  }
  return `${startLabel}–${formatTime(locale, end, timeZone)}`
}

// An end with no parseable start keeps the bare clock: no start, no range to
// misread.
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

// ISO-style YYYY-MM-DD keys compare lexicographically. Pinned to KEY_TAG: the
// `split('/')` below only holds for a `dd/mm/yyyy` locale.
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

// The year is added only outside `now`'s year: the Saved page keeps events from
// any year, where a bare "10.9" is ambiguous.
export function formatAgendaDay(
  locale: Locale,
  d: Date,
  timeZone?: string,
  now?: Date,
): string {
  // The trailing period several languages add ("tis.") is stripped — "tis.
  // 10.9" reads as three fragments.
  const weekday = cachedFormatter(
    intlTag(locale),
    { weekday: 'short' },
    timeZone,
    'agendaday',
  )
    .format(d)
    .replace(/\.$/, '')
  // Read off `dayKey` rather than a second formatter, whose `split('/')` would
  // depend on the locale's date order.
  const [year, month, day] = dayKey(d, timeZone).split('-')
  // Compared through dayKey: on 1 January a UTC-keyed comparison puts half the
  // world's today in last year.
  const suffix =
    now && year !== dayKey(now, timeZone).slice(0, 4) ? `.${year.slice(2)}` : ''
  // Zeros stripped: dayKey pads both parts, and the gutter prints "10.9".
  return `${weekday} ${Number(day)}.${Number(month)}${suffix}`
}

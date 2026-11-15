import { translate } from '#/lib/i18n/translate'
import { proxiedMediaHref } from '#/lib/media/url'
import { bareHost, isDid, safeHref } from '#/lib/url'
import { intlTag } from '#/lib/i18n/locales'
import type { Locale } from '#/lib/i18n/locales'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { CardEvent, EventLocation } from '#/lib/events/types'

// Callers render with 'UTC' during SSR and the first client render, then the
// viewer's zone after mount (useViewerTimeZone), so hydration output matches.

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

function parseDate(iso: string | undefined): Date | null {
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

// A month is a twelfth of a year rather than 30 days, or 364 days prints as 12
// months. One key per unit, since in Slovak the noun inflects with the number.
const DAY_AGO_MS = 86_400_000
const TIME_AGO_STEPS: Array<{ ms: number; key: TimeAgoKey }> = [
  { ms: 60_000, key: 'timeAgo.min' },
  { ms: 3_600_000, key: 'timeAgo.hour' },
  { ms: DAY_AGO_MS, key: 'timeAgo.day' },
  { ms: 7 * DAY_AGO_MS, key: 'timeAgo.week' },
  { ms: (365 / 12) * DAY_AGO_MS, key: 'timeAgo.month' },
  { ms: 365 * DAY_AGO_MS, key: 'timeAgo.year' },
]

// Narrowed to the count-varying keys, so a step pointing at a message that
// takes no `{count}` is a type error rather than a dropped number.
type TimeAgoKey =
  | 'timeAgo.min'
  | 'timeAgo.hour'
  | 'timeAgo.day'
  | 'timeAgo.week'
  | 'timeAgo.month'
  | 'timeAgo.year'

export function formatTimeAgo(
  locale: Locale,
  iso: string,
  now: Date,
): string | null {
  const then = parseDate(iso)
  if (!then) return null
  const diff = now.getTime() - then.getTime()
  for (let i = TIME_AGO_STEPS.length - 1; i >= 0; i -= 1) {
    const step = TIME_AGO_STEPS[i]
    if (diff >= step.ms) {
      const n = Math.floor(diff / step.ms)
      return translate(locale, step.key, { count: n })
    }
  }
  // Also covers a negative delta: a poster's clock skewed ahead of this server.
  return translate(locale, 'timeAgo.justNow')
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

export type WhenGroups = {
  today: CardEvent[]
  thisWeek: CardEvent[]
  later: CardEvent[]
  past: CardEvent[]
}

// The key, not the heading: these are built inside reads that go through the
// public response cache, where a translated string would reach every language.
export type WhenSection = { titleKey: PlainMessageKey; items: CardEvent[] }

export function whenSections(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): WhenSection[] {
  const groups = groupByWhen(events, now, timeZone)
  // Annotated rather than inferred, or the array literal widens `titleKey` to
  // `string`.
  const sections: WhenSection[] = [
    { titleKey: 'when.today', items: groups.today },
    { titleKey: 'when.thisWeek', items: groups.thisWeek },
    { titleKey: 'when.upcoming', items: groups.later },
    { titleKey: 'when.earlier', items: groups.past },
  ]
  return sections.filter((s) => s.items.length > 0)
}

// The one section holding the past. Both sides of the landing feed's split ask
// this rather than re-spelling the key.
export function isPastSection(section: WhenSection): boolean {
  return section.titleKey === 'when.earlier'
}

export function upcomingEvents(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): CardEvent[] {
  const groups = groupByWhen(events, now, timeZone)
  return [...groups.today, ...groups.thisWeek, ...groups.later]
}

// The undated group's empty string cannot collide with a real day key.
export type AgendaDay = { key: string; label: string; items: CardEvent[] }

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

// A key rather than a string, because display.test.ts and the agenda component
// both name this bucket.
export const AGENDA_UNDATED_KEY = 'when.dateTbc' as const

/**
 * Grouped by key rather than by run, so a list that revisits a day folds back
 * into the first group instead of printing the same date twice. Undated last.
 */
export function agendaDays(
  locale: Locale,
  events: CardEvent[],
  timeZone?: string,
  now?: Date,
): AgendaDay[] {
  const byKey = new Map<string, AgendaDay>()
  const undated: CardEvent[] = []
  for (const event of events) {
    const starts = parseDate(event.startsAt)
    if (!starts) {
      undated.push(event)
      continue
    }
    const key = dayKey(starts, timeZone)
    const group = byKey.get(key)
    if (group) group.items.push(event)
    else {
      byKey.set(key, {
        key,
        label: formatAgendaDay(locale, starts, timeZone, now),
        items: [event],
      })
    }
  }
  const days = [...byKey.values()]
  if (undated.length) {
    days.push({
      key: '',
      label: translate(locale, AGENDA_UNDATED_KEY),
      items: undated,
    })
  }
  return days
}

/**
 * The same events a grouped grid would draw, as agenda days — the adapter for a
 * feed that offers both shapes. Flattened rather than re-bucketed, because the
 * sections already carry the order the list wants, and a day straddling two of
 * them (Today and This week meet at midnight) folds back into one gutter.
 */
export function agendaFromSections(
  locale: Locale,
  sections: WhenSection[],
  timeZone?: string,
  now?: Date,
): AgendaDay[] {
  return agendaDays(
    locale,
    sections.flatMap((section) => section.items),
    timeZone,
    now,
  )
}

// Day keys rather than millisecond arithmetic, so a DST transition cannot shift
// an event across a section boundary. The past runs most recent first.
export function groupByWhen(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): WhenGroups {
  const todayKey = dayKey(now, timeZone)
  const weekLimitKey = dayKey(
    new Date(now.getTime() + 7 * 86_400_000),
    timeZone,
  )
  const groups: WhenGroups = { today: [], thisWeek: [], later: [], past: [] }
  for (const event of events) {
    const starts = parseDate(event.startsAt)
    if (!starts) {
      groups.later.push(event)
      continue
    }
    const key = dayKey(starts, timeZone)
    if (key === todayKey) groups.today.push(event)
    else if (key < todayKey) groups.past.push(event)
    else if (key <= weekLimitKey) groups.thisWeek.push(event)
    else groups.later.push(event)
  }
  // Every event here parsed above, so the fallback is only for the type.
  const startMs = (event: CardEvent) =>
    parseDate(event.startsAt)?.getTime() ?? 0
  groups.past.sort((a, b) => startMs(b) - startMs(a))
  return groups
}

// A Map rather than an object literal: the status comes off somebody else's
// PDS, where indexing `…#toString` would resolve to the function.
const STATUS_KEYS = new Map<string, PlainMessageKey>([
  ['cancelled', 'eventStatus.cancelled'],
  ['postponed', 'eventStatus.postponed'],
  ['planned', 'eventStatus.planned'],
  ['rescheduled', 'eventStatus.rescheduled'],
])

export function eventStatusNote(
  locale: Locale,
  status: string | undefined,
): string | null {
  if (!status) return null
  const note = status.split('#').pop()
  if (!note || note === 'scheduled') return null
  const key = STATUS_KEYS.get(note)
  return key === undefined ? note : translate(locale, key)
}

// The inks come in pairs, a saturated one and a greyed "alt" of the same hue —
// keep both. Full literal class strings so the Tailwind scanner finds them.
export const TAG_CHIP_CLASSES: readonly string[] = [
  'bg-[#064bac] text-[#dbe6ff]',
  'bg-[#002861] text-[#cfe0ff]',
  'bg-[#1b3a65] text-[#d6e3f5]',
  'bg-[#8506ac] text-[#f0ddfa]',
  'bg-[#a72d78] text-[#fbdcf3]',
  'bg-[#610044] text-[#fdd6ef]',
  'bg-[#651b4f] text-[#f9daec]',
  'bg-[#005a61] text-[#c8f0f2]',
  'bg-[#004d33] text-[#c9f1e0]',
  'bg-[#1b654c] text-[#d3f0e3]',
  'bg-[#615700] text-[#f1ecc9]',
  'bg-[#613800] text-[#f7ddba]',
  'bg-[#65461b] text-[#f4e1c7]',
]

// The chip inks again rather than a second palette, so an accent stays readable
// as coloured text on light paper — and the reverse in dark mode.
export const VENUE_ACCENT_CLASSES: readonly string[] = [
  'text-[#064bac] dark:text-[#7fb0f5]',
  'text-[#8506ac] dark:text-[#cf8df0]',
  'text-[#a72d78] dark:text-[#e68fc4]',
  'text-[#005a61] dark:text-[#5cc4cc]',
  'text-[#004d33] dark:text-[#66c9a3]',
  'text-[#613800] dark:text-[#d9a866]',
]

// Shared so the wrap cannot drop out of one copy: an unbreakable tag is also
// the flex item's minimum width.
export const TAG_CHIP_LG_CLASS =
  'rounded-chip px-3 py-1 text-sm font-normal wrap-anywhere'

// `wrap-anywhere`, not `break-words`: only `overflow-wrap: anywhere` also
// shrinks min-content, so a long URL wraps inside the row instead of widening
// it.
export const EXTERNAL_LINK_CLASS =
  'inline-flex items-center gap-2 wrap-anywhere text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground'

export const EXTERNAL_LINK_GLYPH_CLASS = 'size-4 shrink-0'

// The colour is stated rather than inherited: the frames print this arrow in
// their fixed red whatever ink the viewer chose.
export const EXTERNAL_LINK_ICON_CLASS = `${EXTERNAL_LINK_GLYPH_CLASS} text-highlight`

// A site link prints its bare domain where a ticket link prints its raw URL.
// Only the text is folded — the href keeps the full URL.
export function siteLabel(url: string): string {
  try {
    return bareHost(new URL(url).hostname)
  } catch {
    return url
  }
}

// A name that is also a link beside names that are not, so the underline rests
// rather than waiting for a hover a touch screen never sends.
export const NAME_LINK_CLASS =
  'wrap-anywhere underline decoration-foreground/30 underline-offset-4 transition hover:decoration-foreground'

// The quieter link register: muted, underline kept for hover, no icon gap.
export const MUTED_LINK_CLASS =
  'text-sm text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline'

function hashString(value: string): number {
  let hash = 5381
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 33) ^ value.charCodeAt(i)
  }
  return hash >>> 0
}

function pick(classes: readonly string[], value: string): string {
  const key = value.trim().toLowerCase()
  return classes[hashString(key) % classes.length]
}

// Plain white for now. TAG_CHIP_CLASSES stays so the coloured chips can come
// back by returning `pick(TAG_CHIP_CLASSES, tag)` here.
export function tagChipClass(_tag: string): string {
  return 'bg-surface text-foreground inset-ring inset-ring-border'
}

export function venueAccentClass(venue: string): string {
  return pick(VENUE_ACCENT_CLASSES, venue)
}

const SAFE_CID = /^[a-z0-9]+$/i

export type ImageVariant = 'feed_thumbnail' | 'feed_fullsize'

// The CDN wants the DID's colons literal, so both pieces are charset-validated
// instead of percent-encoded — neither set admits a path separator.
export function eventImageUrl(
  event: CardEvent,
  variant: ImageVariant = 'feed_fullsize',
): string | null {
  const cid = event.image?.cid
  if (!cid || !SAFE_CID.test(cid) || !isDid(event.did)) return null
  return `https://cdn.bsky.app/img/${variant}/plain/${event.did}/${cid}@jpeg`
}

export type EventCover = {
  url: string
  alt: string
  width?: number
  height?: number
}

// The flattest cover worth capping a description to, as height ÷ width. The
// cover column is ~670px from lg up, so 2:1 is ~334px of prose against the
// fixed cap's ~512; everything a camera produces clears it (16:9 is 0.56).
const FLATTEST_CAPPING_COVER = 1 / 2

/**
 * Only a cover that declares its dimensions can carry the cap: it has to
 * reserve the row height before its bytes arrive. A refusal falls through to
 * the fixed cap.
 */
export function coverCanCap(cover: EventCover | undefined): boolean {
  if (!cover?.width || !cover.height) return false
  return cover.height / cover.width >= FLATTEST_CAPPING_COVER
}

export type LoadedCoverSize = { index: number; width: number; height: number }

/**
 * Null when it adds nothing — `naturalWidth` is 0 on an image that failed to
 * decode.
 */
export function coverSizeOnLoad({
  cover,
  index,
  image,
  loaded,
}: {
  cover: EventCover | undefined
  index: number
  image: { naturalWidth: number; naturalHeight: number }
  loaded: LoadedCoverSize | null
}): LoadedCoverSize | null {
  if (!cover || (cover.width && cover.height)) return null
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height) return null
  if (
    loaded &&
    loaded.index === index &&
    loaded.width === width &&
    loaded.height === height
  ) {
    return null
  }
  return { index, width, height }
}

export function coverWithLoadedSize(
  cover: EventCover | undefined,
  index: number,
  loaded: LoadedCoverSize | null,
): EventCover | undefined {
  if (!cover || (cover.width && cover.height)) return cover
  if (!loaded || loaded.index !== index) return cover
  return { ...cover, width: loaded.width, height: loaded.height }
}

export type DescriptionClip = 'none' | 'cover' | 'height'

/**
 * Only "no cover at all" is permanent: pass `cover` through coverWithLoadedSize
 * and a missing size lasts the length of the load. Deliberately never releases
 * `fits`.
 */
export function descriptionClip({
  hasDescription,
  cover,
  expanded,
  fits,
}: {
  hasDescription: boolean
  cover: EventCover | undefined
  expanded: boolean
  fits: boolean
}): DescriptionClip {
  if (!hasDescription || expanded || fits) return 'none'
  return coverCanCap(cover) ? 'cover' : 'height'
}

/**
 * Null where no clip is in effect: every class applying the cap is
 * `lg:`-prefixed, so below that breakpoint equal scroll and client heights mean
 * "no clip".
 */
export function clipVerdict(box: {
  overflowY: string
  scrollHeight: number
  clientHeight: number
}): boolean | null {
  if (box.overflowY !== 'hidden') return null
  // A pixel of slack: a fractional line height rounds the scroll height up past
  // the client height in a box that is hiding nothing.
  return box.scrollHeight > box.clientHeight + 1
}

/**
 * "It fits" waits for the real face: a webfont swapping in can only make the
 * prose taller, with nothing left observing it. "It overflows" is safe to
 * report early.
 */
export function clipVerdictIsFinal(
  verdict: boolean,
  fontsReady: boolean,
): boolean {
  return verdict || fontsReady
}

/**
 * `overflow: hidden` takes the scrollbar away but not the scrollport:
 * find-in-page can scroll a clipped box with no way for the reader to scroll
 * back.
 */
export function recoverClippedScroll(box: { scrollTop: number }): boolean {
  if (box.scrollTop === 0) return false
  box.scrollTop = 0
  return true
}

// venuecms serves these site-relative media paths at www.venuecms.com/media/.
// The charset admits no '%', '..' or empty segment, so nothing escapes the
// prefix.
const VENUECMS_MEDIA_PATH =
  /^sites\/[A-Za-z0-9_-]+\/media(?:\/(?!\.+(?:\/|$))[A-Za-z0-9._-]+)+$/

function artistImageUrl(image: string | undefined): string | undefined {
  // Those responses will not paint cross-origin; proxiedMediaHref swaps them
  // for the same path on this origin.
  const direct = safeHref(image)
  if (direct) return proxiedMediaHref(direct)
  if (!image || !VENUECMS_MEDIA_PATH.test(image)) return undefined
  return `https://www.venuecms.com/media/${image}`
}

// Each candidate carries its own metadata, so alt and dimensions cannot
// describe a different image than the one rendered. Callers step down on load
// errors.
export function eventCoverCandidates(
  event: CardEvent,
  variant: ImageVariant,
): EventCover[] {
  const covers: EventCover[] = []
  const url = eventImageUrl(event, variant)
  if (url) {
    covers.push({
      url,
      alt: event.image?.alt ?? '',
      width: event.image?.width,
      height: event.image?.height,
    })
  }
  for (const artist of event.artists ?? []) {
    const href = artistImageUrl(artist.image)
    if (href) covers.push({ url: href, alt: '' })
  }
  return covers
}

export function locationLabel(locations: EventLocation[]): string | null {
  for (const l of locations) {
    const parts = [l.name, l.locality, l.country].filter((v): v is string =>
      Boolean(v),
    )
    if (parts.length) return parts.join(', ')
  }
  return null
}

/**
 * `verified` may only appear when the printed line *is* the publishing repo's own
 * claimed name, since the tick vouches for the publisher. The sidecar name leads
 * because a VenueCMS site with no atproto account publishes through the shared
 * venuecms.com identity.
 */
/**
 * One venue's entry in a whole list's claim map, in the three states venueLine
 * reads: a name, `null` for a claim made under no name, `undefined` for a
 * publisher that claimed nothing. A Map miss answers `undefined` for the last
 * two alike, which would tick a venue nobody can vouch for.
 */
export function claimedNameFor(
  claimedNames: ReadonlyMap<string, string | null> | undefined,
  did: string,
): string | null | undefined {
  return claimedNames?.has(did) ? (claimedNames.get(did) ?? null) : undefined
}

export type VenueLine = { label: string | null; verified: boolean }

export function venueLine(
  event: CardEvent,
  // undefined when the publisher has claimed no venue page; null when it has,
  // under no name of its own.
  claimedName?: string | null,
): VenueLine {
  const sidecar = event.venueName ?? null
  const label = sidecar ?? claimedName ?? locationLabel(event.locations)
  return {
    label,
    verified: typeof claimedName === 'string' && label === claimedName,
  }
}

// This string is exactly what a map link sends as its `?q=`, so the text read
// and the place opened cannot drift apart.
export function addressText(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

// Trimmed before the emptiness checks, unlike addressText: a whitespace-only
// field prints as a visibly blank row here.
export function addressRows(l: EventLocation): string[] {
  const part = (v: string | undefined) => v?.trim() ?? ''
  const join = (vals: string[], sep: string) =>
    vals.filter((v) => v !== '').join(sep)
  const town = join([part(l.locality), part(l.postalCode)], ' ')
  const rest = join([part(l.region), part(l.country)], ', ')
  return [part(l.street), town, rest].filter((row) => row !== '')
}

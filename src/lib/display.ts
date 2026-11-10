import { translate } from '#/lib/i18n/translate'
import { proxiedMediaHref } from '#/lib/media/url'
import { bareHost, isDid, safeHref } from '#/lib/url'
import { intlTag } from '#/lib/i18n/locales'
import type { Locale } from '#/lib/i18n/locales'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { CardEvent, EventLocation } from '#/lib/events/types'

// Every formatter takes an optional IANA timeZone. Callers render with 'UTC'
// during SSR and the first client render, then re-render with the viewer's zone
// after mount (see useViewerTimeZone), which keeps server and hydration output
// identical without suppressHydrationWarning.
//
// The display formatters also take the viewer's locale (VEN-1096). Everything
// here used to be pinned to 'en-GB', which is how a fully translated page went
// on printing "SATURDAY 4 JULY 2026" above a Swedish card — a weekday and a
// month name are copy, and they are the copy that appears on literally every
// event in the app. Intl has the names for all five languages already; the
// only thing missing was asking it for the right ones.

const formatterCache = new Map<string, Intl.DateTimeFormat>()

// The tag the *key* formatter is pinned to, which is deliberately not the
// viewer's.
//
// `dayKey` does not print a language; it produces a sortable YYYY-MM-DD string
// that the grouping logic compares and splits. That is a parsing contract, so
// it needs one fixed, known output shape — 'en-GB' gives `dd/mm/yyyy`, which
// dayKey reverses into ISO. Letting the viewer's locale reach it would be a
// silent correctness bug rather than a cosmetic one: Swedish already formats
// as `2026-11-10` and Slovak as `10. 11. 2026`, so the split would yield a
// different key per language and the feed's day grouping would come apart.
const KEY_TAG = 'en-GB'

function cachedFormatter(
  // A BCP-47 tag, not a `Locale`: callers pass `intlTag(locale)` for display
  // and KEY_TAG for identity, and those are different kinds of thing.
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
  cacheKey: string,
): Intl.DateTimeFormat {
  // The locale is part of the cache key now. Without it the first language to
  // render a given shape would answer every other language from the cache —
  // which is the bug this whole change is about, reintroduced one level down
  // and much harder to see.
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

// The card's uppercase date line: formatDateTitle with the register applied, so
// the event page's heading and the card grid cannot drift (VEN-1037).
//
// `toUpperCase` without a locale argument on purpose. The locale-aware
// `toLocaleUpperCase` differs from it in exactly one way that matters here —
// Turkish dotless uppercase i — and this app ships no Turkish; meanwhile
// passing a BCP-47 tag Intl accepts but `toLocaleUpperCase` does not would
// throw. German ß uppercasing to SS is the same in both.
export function formatDateLine(
  locale: Locale,
  iso: string | undefined,
  timeZone?: string,
): string | null {
  return formatDateTitle(locale, iso, timeZone)?.toUpperCase() ?? null
}

// The mixed-case editorial date — "Saturday 4 July 2026", "lördag 4 juli 2026".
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
      // Dropped because en-GB writes "Saturday, 4 July 2026" and the frames
      // print no comma. Harmless in the other four, none of which puts one
      // there — and a stray comma is a thing to remove in any language.
      .replaceAll(',', '')
  )
}

// Relative recency for the venue page's News rail — "12 mins ago". Lowercase;
// the frame uppercases it in CSS.
//
// A month is a twelfth of a year rather than 30 days, or the band just under a
// year prints a unit that should have rolled over (364 days reads as 12 months).
// One catalog key per unit rather than a shared "{count} {unit} ago" with the
// unit translated separately: in Slovak the noun inflects with the number
// ("1 hodinu" / "2 hodiny" / "5 hodín"), so a unit word cannot be glued onto a
// number and still be grammatical. Each key carries its own plural forms.
const DAY_AGO_MS = 86_400_000
const TIME_AGO_STEPS: Array<{ ms: number; key: TimeAgoKey }> = [
  { ms: 60_000, key: 'timeAgo.min' },
  { ms: 3_600_000, key: 'timeAgo.hour' },
  { ms: DAY_AGO_MS, key: 'timeAgo.day' },
  { ms: 7 * DAY_AGO_MS, key: 'timeAgo.week' },
  { ms: (365 / 12) * DAY_AGO_MS, key: 'timeAgo.month' },
  { ms: 365 * DAY_AGO_MS, key: 'timeAgo.year' },
]

// Narrowed to the count-varying recency keys, so a step added here must point
// at a message that actually takes a `{count}` — a plain key would be a type
// error at the `translate(locale, step.key, { count: n })` below rather than a
// message rendered with its number dropped.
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

// `hour12: false` is kept across every language: the frames print a 24-hour
// clock, and four of the five locales here use one natively anyway. Passing
// the locale still matters for the separator and the digits.
function formatTime(locale: Locale, d: Date, timeZone?: string): string {
  return cachedFormatter(
    intlTag(locale),
    { hour: '2-digit', minute: '2-digit', hour12: false },
    timeZone,
    'time',
  ).format(d)
}

// Delegates to the range formatter so the two cannot diverge; a range with no
// end is exactly the bare start label.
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
  // An end on a later calendar day gets its date spelled out so multi-day
  // events don't read as a same-night range.
  if (dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${startLabel} – ${formatShortDate(locale, end, timeZone)} ${formatTime(locale, end, timeZone)}`
  }
  return `${startLabel}–${formatTime(locale, end, timeZone)}`
}

// The event page's end line: a clock when the event ends the night it starts,
// the date spelled out when it doesn't. An end with no parseable start keeps the
// bare clock — with no start there is no range to misread.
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

// ISO-style YYYY-MM-DD keys compare lexicographically.
//
// Pinned to KEY_TAG and takes no viewer locale: this is an identity, not a
// label. See the note on KEY_TAG — the `split('/')` below only holds for a
// `dd/mm/yyyy` locale, and day grouping comparing keys from two different
// languages would silently split one day into two.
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

// A section carries the *key* for its heading, not the heading (VEN-1096).
//
// Two reasons it is a key and not a translated string. The honest one: these
// sections are built on the server inside reads that go through the public
// response cache (lib/cache.ts), and a translated heading baked into a cached
// payload would be served to every other language — the one i18n mistake this
// codebase cannot make. The second: `whenSections` is pure and heavily tested,
// and a key keeps it that way.
//
// `PlainMessageKey` rather than `MessageKey`: these four headings interpolate
// nothing, and narrowing to the no-params keys is what lets the component
// render `t(section.titleKey)` without the type system demanding the union of
// every placeholder in the catalog.
export type WhenSection = { titleKey: PlainMessageKey; items: CardEvent[] }

// Fixed titles in fixed order with empty buckets dropped, so a renamed or added
// bucket cannot drift between routes.
export function whenSections(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): WhenSection[] {
  const groups = groupByWhen(events, now, timeZone)
  // Annotated rather than inferred: without it the array literal widens
  // `titleKey` to `string`, which is not a `PlainMessageKey` and so is not a
  // `WhenSection`.
  const sections: WhenSection[] = [
    { titleKey: 'when.today', items: groups.today },
    { titleKey: 'when.thisWeek', items: groups.thisWeek },
    { titleKey: 'when.upcoming', items: groups.later },
    { titleKey: 'when.earlier', items: groups.past },
  ]
  return sections.filter((s) => s.items.length > 0)
}

// The non-past buckets flattened in whenSections' order, kept here so a new or
// renamed bucket updates every consumer of "upcoming".
export function upcomingEvents(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): CardEvent[] {
  const groups = groupByWhen(events, now, timeZone)
  return [...groups.today, ...groups.thisWeek, ...groups.later]
}

// `key` is the dayKey the group formed on, except for the undated group, whose
// empty string cannot collide with a real day.
export type AgendaDay = { key: string; label: string; items: CardEvent[] }

// The gutter label: short weekday, then day.month — "Tue 10.9". The year is
// added only when the day falls outside `now`'s year: dropping it is what makes
// a gutter a gutter, but the Saved page keeps events from any year, where a bare
// "10.9" is ambiguous. `now` is optional for lists that cannot reach one.
export function formatAgendaDay(
  locale: Locale,
  d: Date,
  timeZone?: string,
  now?: Date,
): string {
  // The one translated part: the weekday abbreviation. The trailing period
  // several languages add ("tis.", "Di.") is stripped, because the numbers
  // after it already carry periods as separators and "tis. 10.9" reads as
  // three fragments.
  const weekday = cachedFormatter(
    intlTag(locale),
    { weekday: 'short' },
    timeZone,
    'agendaday',
  )
    .format(d)
    .replace(/\.$/, '')
  // Read off `dayKey` rather than formatted again. dayKey is already a
  // fixed-shape YYYY-MM-DD in the right zone, so this needs no second
  // formatter and no `split('/')` that depends on a locale's date order —
  // which is what the previous version did, and what would have produced
  // "tis 2026.11" the moment the viewer's locale reached it.
  const [year, month, day] = dayKey(d, timeZone).split('-')
  // Compared through dayKey so "which year" is asked in the viewer's zone; on 1
  // January a UTC-keyed comparison puts half the world's today in last year.
  const suffix =
    now && year !== dayKey(now, timeZone).slice(0, 4) ? `.${year.slice(2)}` : ''
  // Zeros stripped: dayKey pads both parts, and the gutter prints "10.9".
  return `${weekday} ${Number(day)}.${Number(month)}${suffix}`
}

// Events reach this group because the record carried no `startsAt` at all.
// The undated bucket's gutter label, as a key. Exported because display.test.ts
// and the agenda component both name this bucket, and a key is the one form of
// it that is the same in every language.
export const AGENDA_UNDATED_KEY = 'when.dateTbc' as const

/**
 * An event list as consecutive days, for the agenda layout.
 *
 * Order is the caller's, both between groups and inside them. Grouping is by key
 * rather than by run, so a list that revisits a day folds back into the first
 * group instead of printing the same date twice. The undated group is always
 * last. `now` only reaches the labels (see formatAgendaDay).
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
 * whenSections' section order, flattened: today, this week, upcoming, then the
 * past, most recent first (VEN-1032).
 *
 * agendaDays keeps the caller's order on purpose, so without this the Saved
 * page — sorted ascending by start — opens on the oldest event the viewer ever
 * saved. Undated events ride in the upcoming bucket; agendaDays lifts them out.
 */
export function agendaUpcomingFirst(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): CardEvent[] {
  const groups = groupByWhen(events, now, timeZone)
  return [...groups.today, ...groups.thisWeek, ...groups.later, ...groups.past]
}

// Buckets by calendar day in the given zone: today, the following 7 days,
// everything further out (undated events included), and already-started days.
// Day keys rather than millisecond arithmetic keep DST transitions from shifting
// events across section boundaries. The past runs most recent first.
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

// Only the default confirmed state stays quiet; the lexicon's other statuses
// are information the viewer needs.
// The lexicon's status values, to the key each is said with (VEN-1096). The
// token used to be rendered raw, so a cancelled event printed "cancelled" —
// uppercased by CSS into "CANCELLED" — above an otherwise fully translated
// page. `scheduled` is absent because it is the normal case and says nothing.
//
// A record can carry a status outside this set: `status` is a string in the
// lexicon and other publishers extend it. Such a token falls through to being
// printed as it is written, which is the same trade `interpolate` makes for an
// unknown placeholder — the raw value on the page is a bug report, where
// returning null would silently drop the one line saying an event is off.
// A Map, not an object literal. `note` comes out of a record on somebody
// else's PDS, so indexing a plain object with it reaches Object.prototype: a
// status of `…#toString` resolved to the *function* rather than to undefined,
// and the raw-token fallback below then returned a non-string — which threw
// "Objects are not valid as a React child" on the event page and
// `toUpperCase is not a function` out of /api/feed.xml. `isLoginErrorCode`
// guards the same shape with Object.hasOwn; a Map has no prototype chain to
// fall through to at all.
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

// Chip palette sampled off the "Genres, Artforms & Topics" block of the
// Riso-Style frames (node 282-4983). The inks come in pairs — a saturated one
// and a greyed "alt" of the same hue — and keeping both is the point, so don't
// collapse them as near duplicates. Full literal class strings so the Tailwind
// scanner picks them up.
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

// The chip inks again rather than a second palette: an accent is coloured text
// on light paper, so it has to be a dark ink to stay readable — and the reverse
// in dark mode.
export const VENUE_ACCENT_CLASSES: readonly string[] = [
  'text-[#064bac] dark:text-[#7fb0f5]',
  'text-[#8506ac] dark:text-[#cf8df0]',
  'text-[#a72d78] dark:text-[#e68fc4]',
  'text-[#005a61] dark:text-[#5cc4cc]',
  'text-[#004d33] dark:text-[#66c9a3]',
  'text-[#613800] dark:text-[#d9a866]',
]

// TagChip at a larger size, sharing its `rounded-chip` corner. Shared so the
// wrap cannot drop out of one copy: a tag is free-form text with no break
// opportunity of its own, in a wrapping flex row where an unbreakable token is
// also the item's minimum width (VEN-990).
export const TAG_CHIP_LG_CLASS =
  'rounded-chip px-3 py-1 text-sm font-normal wrap-anywhere'

// The one way an outbound URL is shown: the icon, then the link's own text.
// `wrap-anywhere`, not `break-words`: the text is a flex item here, and
// `overflow-wrap: anywhere` is the one that also shrinks min-content, so a long
// URL wraps inside the row instead of widening it (VEN-990).
export const EXTERNAL_LINK_CLASS =
  'inline-flex items-center gap-2 wrap-anywhere text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground'

// Geometry only; the event page's credit glyph shares the size but not the
// colour.
export const EXTERNAL_LINK_GLYPH_CLASS = 'size-4 shrink-0'

// The colour is stated rather than inherited: the frames print this arrow in
// their fixed red whatever ink the viewer chose (VEN-1044; --highlight in
// styles.css). Kept out of EXTERNAL_LINK_CLASS, which colours the text too.
export const EXTERNAL_LINK_ICON_CLASS = `${EXTERNAL_LINK_GLYPH_CLASS} text-highlight`

// A site link prints its bare domain ("larryscorner.nu ↗") where a ticket link
// prints its raw URL; a path or query there would be the href repeated, not
// information (VEN-1075). Only the text is folded — the href keeps the full URL.
// The fallback returns the input, since callers already gate on safeHref.
export function siteLabel(url: string): string {
  try {
    return bareHost(new URL(url).hostname)
  } catch {
    return url
  }
}

// A name that is also a link, sitting in a line beside names that are not, so
// the underline rests rather than waiting for a hover a touch screen never
// sends. `wrap-anywhere` because both labels come straight off a record with no
// cap (VEN-1055).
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

// Every tag is plain white for now, outlined so a chip on a white page still
// reads as a chip. TAG_CHIP_CLASSES stays so the coloured chips can come back by
// returning `pick(TAG_CHIP_CLASSES, tag)` here.
export function tagChipClass(_tag: string): string {
  return 'bg-surface text-foreground inset-ring inset-ring-border'
}

export function venueAccentClass(venue: string): string {
  return pick(VENUE_ACCENT_CLASSES, venue)
}

const SAFE_CID = /^[a-z0-9]+$/i

export type ImageVariant = 'feed_thumbnail' | 'feed_fullsize'

// cdn.bsky.app resolves the DID to its PDS and serves any public blob by
// (did, cid), so no per-repo PDS resolution is needed. The CDN wants the DID's
// colons literal, so both pieces are charset-validated instead of
// percent-encoded — neither set admits a path separator.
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

// The flattest cover worth capping a description to, as height ÷ width.
//
// A refusal buys the fixed cap rather than no cap (descriptionClip), so the
// question is whether this row is worth having in place of 32rem. The cover
// column is ~670px from lg up, so 2:1 is ~334px of prose against the fixed cap's
// ~512; 3:1 and 6:1 are not the same order. Everything a camera produces clears
// it (16:9 is 0.56), so what drops to the fixed cap is banners and letterboxes
// — and they lose nothing, since the cut carries the same fade either way.
const FLATTEST_CAPPING_COVER = 1 / 2

/**
 * Whether a cover can carry the event description's cap (VEN-1046).
 *
 * The cap is the height of the grid row the cover sits in, so it only works
 * while the cover *reserves* that height before its bytes arrive — the intrinsic
 * ratio its width and height attributes give it. A cover without them is 0px
 * tall until it loads. A refusal falls through to the fixed cap
 * (descriptionClip), and a fallback can still join the row cap by being measured
 * on load rather than declaring up front (coverWithLoadedSize).
 */
export function coverCanCap(cover: EventCover | undefined): boolean {
  if (!cover?.width || !cover.height) return false
  return cover.height / cover.width >= FLATTEST_CAPPING_COVER
}

/**
 * The size a cover's own bytes turned out to be, tagged with the candidate it
 * was read off (VEN-1065): a cover that fails to load steps the route down to
 * the next candidate, and the dead image's dimensions must not cap against a row
 * height no element has.
 */
export type LoadedCoverSize = { index: number; width: number; height: number }

/**
 * What a loaded cover element adds to what the route already holds, or null when
 * it adds nothing (VEN-1065): the cover already declares both dimensions, the
 * element reports 0 for either (not a measurement — `naturalWidth` is 0 on an
 * image the browser could not decode), or `loaded` already says exactly this.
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

/**
 * The cover as the layout now knows it: the candidate, plus whatever its load
 * taught us about a size it never declared (VEN-1065). Handing the width and
 * height back to the element keeps the reservation true for any later layout of
 * the same hero, where "it is already loaded" is not something CSS can be told.
 */
export function coverWithLoadedSize(
  cover: EventCover | undefined,
  index: number,
  loaded: LoadedCoverSize | null,
): EventCover | undefined {
  if (!cover || (cover.width && cover.height)) return cover
  if (!loaded || loaded.index !== index) return cover
  return { ...cover, width: loaded.width, height: loaded.height }
}

/**
 * Which cap is holding an event description back (VEN-1065). `'cover'` is the
 * row-height cap of VEN-1046 — the better of the two, because the cut lands on a
 * line the design already draws and it is the only one that reshapes the body
 * (eventDetailCells). `'height'` is a fixed height for prose with no cover to
 * take one from; the reader sees the same fade and the same Read more.
 */
export type DescriptionClip = 'none' | 'cover' | 'height'

/**
 * Which of those applies right now (VEN-1065).
 *
 * Three ways to the fixed cap: a cover that declares no dimensions to reserve a
 * row height with, an event with no cover at all, and a cover flatter than
 * FLATTEST_CAPPING_COVER. Only the middle is permanent — pass `cover` through
 * coverWithLoadedSize and the first lasts the length of the load.
 *
 * That hand-over moves the page: the facts and the lineup change grid rows with
 * the body's shape (eventDetailCells), roughly a row gap a frame after the hero
 * paints. Accepted, since otherwise a fallback hero is shut out of the row cap
 * for good. It deliberately does not also release `fits`.
 *
 * `fits` and `expanded` are the route's state rather than this function's.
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
 * What a capped description's own geometry says about the clip, or null where
 * there is no clip in effect to have a verdict about (VEN-1046).
 *
 * That null is why this is a decision and not a comparison: every class applying
 * the cap is `lg:`-prefixed, so below that breakpoint `scrollHeight ===
 * clientHeight` means "no clip", not "the prose fits" — reported as a verdict it
 * would latch the route's one-way `fits`. Asked of the box's own computed
 * overflow rather than through a matchMedia, so there is no second copy of `lg`
 * to fall out of step with the classes that are the actual condition.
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
 * Whether a clip verdict can be the cap's last word (VEN-1046).
 *
 * Nothing takes the route's `fits` back, so "the prose fits" waits for the real
 * face: measured against a fallback, a webfont swapping in under
 * `font-display: swap` can only make the prose taller, with nothing left
 * observing it. "It overflows" costs nothing to report early. One other thing
 * releases it — a step down the candidate chain, which retires the cover the
 * verdict was about rather than contradicting it.
 */
export function clipVerdictIsFinal(
  verdict: boolean,
  fontsReady: boolean,
): boolean {
  return verdict || fontsReady
}

/**
 * Pull a clipped description back to its top, answering whether it had been
 * scrolled away from it (VEN-1046).
 *
 * `overflow: hidden` takes the scrollbar away but not the scrollport: tab to a
 * link below the cut, or find-in-page a clipped word, and the UA scrolls the box
 * there with no way for the reader to scroll back. A non-zero scrollTop is the
 * whole signal, and the caller's cue to expand.
 */
export function recoverClippedScroll(box: { scrollTop: number }): boolean {
  if (box.scrollTop === 0) return false
  box.scrollTop = 0
  return true
}

// venuecms extras sidecars store artist images as site-relative media paths
// ("sites/<siteId>/media/<file>"), which venuecms serves at
// www.venuecms.com/media/<path>, so they resolve at display time rather than
// needing a re-ingest. The charset admits no '%', '..' segment, or empty
// segment, so nothing can escape the /media/ prefix.
const VENUECMS_MEDIA_PATH =
  /^sites\/[A-Za-z0-9_-]+\/media(?:\/(?!\.+(?:\/|$))[A-Za-z0-9._-]+)+$/

function artistImageUrl(image: string | undefined): string | undefined {
  // In practice every absolute URL here points at app.venuecms.com/api/v2/media/,
  // whose responses a browser will not paint cross-origin; proxiedMediaHref swaps
  // those for the same path on this origin (see lib/media/url.ts).
  const direct = safeHref(image)
  if (direct) return proxiedMediaHref(direct)
  if (!image || !VENUECMS_MEDIA_PATH.test(image)) return undefined
  return `https://www.venuecms.com/media/${image}`
}

// Cover candidates in preference order: the record's own media[] cover via the
// blob CDN, then artist images from the extras sidecar. Each carries its own
// metadata so alt/dimensions never describe a different image than the one
// rendered; callers step down the list on load errors.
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
 * The venue line under an event's title, and whether it may carry a verified
 * tick (VEN-1032). One rule, because the card and the agenda both draw it and
 * two copies drifted within an hour of being written.
 *
 * Three sources, best first: `event.venueName` from the VenueCMS sidecar, which
 * names the venue that actually put the event on (a VenueCMS site with no
 * atproto account publishes through the shared venuecms.com identity, so ranking
 * the repo first would title all of its events with the aggregator's name);
 * `claimedName`, the publishing repo's own name from its presence record; then
 * the room, via locationLabel.
 *
 * `verified` may only appear when the line printed *is* that repo's own claimed
 * name, since the tick vouches for the publisher. So it refuses a claim with no
 * name of its own, where the line falls through to a room, and a sidecar-named
 * event from a claimed aggregator, where the line names a venue nobody verified.
 */
export type VenueLine = { label: string | null; verified: boolean }

export function venueLine(
  event: CardEvent,
  // undefined when the publisher has not claimed a venue page at all; null
  // when it has, under no name of its own.
  claimedName?: string | null,
): VenueLine {
  const sidecar = event.venueName ?? null
  const label = sidecar ?? claimedName ?? locationLabel(event.locations)
  return {
    label,
    // The printed line is what the tick is read against, so the test has to be
    // about the line.
    verified: typeof claimedName === 'string' && label === claimedName,
  }
}

// An EventLocation as one full postal line, in postal order. `name` leads
// because a geocoder resolves it best, and this string is exactly what a map
// link sends as its `?q=` — so the text the viewer reads and the place the link
// opens cannot drift apart (VEN-1005).
export function addressText(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

// The same fields as the frame's stacked block (VEN-1044): the street on its own
// line, then the town with its code beside it, then whatever the record says
// past the town. The name is the block's bold heading rather than a row.
//
// Trimmed before the emptiness checks, where addressText can stay verbatim: a
// whitespace-only field costs the joined line a stray comma, but prints as a
// visibly blank row here.
export function addressRows(l: EventLocation): string[] {
  const part = (v: string | undefined) => v?.trim() ?? ''
  const join = (vals: string[], sep: string) =>
    vals.filter((v) => v !== '').join(sep)
  const town = join([part(l.locality), part(l.postalCode)], ' ')
  const rest = join([part(l.region), part(l.country)], ', ')
  return [part(l.street), town, rest].filter((row) => row !== '')
}

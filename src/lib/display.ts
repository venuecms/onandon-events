import { proxiedMediaHref } from '#/lib/media/url'
import { bareHost, isDid, safeHref } from '#/lib/url'
import type { CardEvent, EventLocation } from '#/lib/events/types'

// Presentation helpers for the App View v0 design language: uppercase
// editorial date lines, 24h time ranges, day-based sections, and the
// deterministic color system for tag chips and venue accents.
//
// Every formatter takes an optional IANA timeZone. Callers render with
// 'UTC' during SSR and the first client render, then re-render with the
// viewer's zone after mount (see useViewerTimeZone) — that keeps server
// and hydration output identical without suppressHydrationWarning.

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function cachedFormatter(
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
  cacheKey: string,
): Intl.DateTimeFormat {
  const key = `${cacheKey}|${timeZone ?? 'local'}`
  let fmt = formatterCache.get(key)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', { ...options, timeZone })
    formatterCache.set(key, fmt)
  }
  return fmt
}

function parseDate(iso: string | undefined): Date | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

// The cards' uppercase editorial line, as the mixed-case title below with
// the register applied — one source of truth for the date format, so the
// event page's heading and the card grid cannot drift (VEN-1037).
export function formatDateLine(
  iso: string | undefined,
  timeZone?: string,
): string | null {
  return formatDateTitle(iso, timeZone)?.toUpperCase() ?? null
}

// The event page's heading sets the editorial date in mixed case —
// "Saturday 4 July 2026" — per the Event Page frame (VEN-1037); the card
// grid's formatDateLine above is this, uppercased.
export function formatDateTitle(
  iso: string | undefined,
  timeZone?: string,
): string | null {
  const d = parseDate(iso)
  if (!d) return null
  return cachedFormatter(
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
    timeZone,
    'dateline',
  )
    .format(d)
    .replaceAll(',', '')
}

// How long ago a post landed, for the venue page's News rail — "12 mins
// ago", the App View v0 frame's label (which sets it in uppercase via CSS,
// so this returns lowercase words). Relative rather than a dateline because
// a social feed's timestamps are about recency, not calendars, and relative
// labels need no viewer time zone.
//
// A month is a twelfth of the year rather than 30 days, or the band just
// under a year prints the unit that should have rolled over — 364 days at
// 30-day months is "12 months ago".
const DAY_AGO_MS = 86_400_000
const TIME_AGO_STEPS: Array<{ ms: number; unit: string }> = [
  { ms: 60_000, unit: 'min' },
  { ms: 3_600_000, unit: 'hour' },
  { ms: DAY_AGO_MS, unit: 'day' },
  { ms: 7 * DAY_AGO_MS, unit: 'week' },
  { ms: (365 / 12) * DAY_AGO_MS, unit: 'month' },
  { ms: 365 * DAY_AGO_MS, unit: 'year' },
]

export function formatTimeAgo(iso: string, now: Date): string | null {
  const then = parseDate(iso)
  if (!then) return null
  const diff = now.getTime() - then.getTime()
  for (let i = TIME_AGO_STEPS.length - 1; i >= 0; i -= 1) {
    const step = TIME_AGO_STEPS[i]
    if (diff >= step.ms) {
      const n = Math.floor(diff / step.ms)
      return `${n} ${step.unit}${n === 1 ? '' : 's'} ago`
    }
  }
  // Under a minute — and under zero: a poster's clock skewed ahead of this
  // server would otherwise print a post from the future, and "just now" is
  // the honest label for both ends of a small skew.
  return 'just now'
}

function formatTime(d: Date, timeZone?: string): string {
  return cachedFormatter(
    { hour: '2-digit', minute: '2-digit', hour12: false },
    timeZone,
    'time',
  ).format(d)
}

// One time on its own, for the event page's start line. A wrapper over the
// range formatter rather than a second parse-and-format path, so the two
// can't diverge; a range with no end is exactly the bare start label.
export function formatClock(
  iso: string | undefined,
  timeZone?: string,
): string | null {
  return formatTimeRange(iso, undefined, timeZone)
}

function formatShortDate(d: Date, timeZone?: string): string {
  return cachedFormatter(
    { day: 'numeric', month: 'long' },
    timeZone,
    'shortdate',
  )
    .format(d)
    .toUpperCase()
}

export function formatTimeRange(
  startIso: string | undefined,
  endIso: string | undefined,
  timeZone?: string,
): string | null {
  const start = parseDate(startIso)
  if (!start) return null
  const startLabel = formatTime(start, timeZone)
  const end = parseDate(endIso)
  if (!end) return startLabel
  // An end on a later calendar day gets its date spelled out so multi-day
  // events don't read as a same-night range.
  if (dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${startLabel} – ${formatShortDate(end, timeZone)} ${formatTime(end, timeZone)}`
  }
  return `${startLabel}–${formatTime(end, timeZone)}`
}

// The event page's end line: a clock when the event ends the night it
// starts, the date spelled out when it doesn't — the same multi-day
// safeguard formatTimeRange applies to the heading's range, so the facts
// row can't present a three-day festival as a same-night show (VEN-1037).
// An end with no parseable start keeps the bare clock: with no start there
// is no range to misread.
export function formatEndTime(
  startIso: string | undefined,
  endIso: string | undefined,
  timeZone?: string,
): string | null {
  const end = parseDate(endIso)
  if (!end) return null
  const start = parseDate(startIso)
  if (start && dayKey(start, timeZone) !== dayKey(end, timeZone)) {
    return `${formatShortDate(end, timeZone)} ${formatTime(end, timeZone)}`
  }
  return formatTime(end, timeZone)
}

// ISO-style YYYY-MM-DD keys compare lexicographically.
export function dayKey(d: Date, timeZone?: string): string {
  return cachedFormatter(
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

export type WhenSection = { title: string; items: CardEvent[] }

// The canonical section list for every event-grid page (home, feed, venue):
// fixed titles in fixed order with empty buckets dropped, so a renamed or
// added bucket can never drift between routes.
export function whenSections(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): WhenSection[] {
  const groups = groupByWhen(events, now, timeZone)
  return [
    { title: 'Today', items: groups.today },
    { title: 'This week', items: groups.thisWeek },
    { title: 'Upcoming', items: groups.later },
    { title: 'Earlier', items: groups.past },
  ].filter((s) => s.items.length > 0)
}

// The buckets that are not the past, flattened in whenSections' order —
// what the event page's "More events" teaser shows (VEN-1037). Beside
// groupByWhen rather than hand-flattened at a call site, so a new or
// renamed bucket updates every consumer of "upcoming" in this one file
// (agendaUpcomingFirst is the other reader of this shape).
export function upcomingEvents(
  events: CardEvent[],
  now: Date,
  timeZone?: string,
): CardEvent[] {
  const groups = groupByWhen(events, now, timeZone)
  return [...groups.today, ...groups.thisWeek, ...groups.later]
}

// One day of an agenda list: the gutter label, and the events on that day in
// the order the caller handed them over.
//
// `key` is the dayKey the group was formed on, except for the undated group,
// which has none — the empty string is not a date any event can carry, so it
// cannot collide with a real day.
export type AgendaDay = { key: string; label: string; items: CardEvent[] }

// The Riso-Style frames' gutter label: short weekday, then day.month —
// "Tue 10.9". The frames hand-write "Tues"; Intl's `short` weekday is "Tue"
// in en-GB and there is no width between `short` and `long`, so the app says
// Tue/Wed/Thu rather than shipping a hand-rolled weekday table.
//
// The year is added only when the day is not in `now`'s year, and that
// conditional is load-bearing rather than a nicety. Dropping the year is
// what makes a gutter a gutter — "10.9" beside "11.9" reads as adjacent
// where two spelled-out dates do not — but the Saved page is an agenda of
// the viewer's own list, which keeps events from any year, and the grid it
// replaced printed formatDateLine ("WEDNESDAY 10 SEPTEMBER 2025") on every
// card. An undated "10.9" there is ambiguous by exactly the amount that
// matters.
//
// `now` optional, so a caller whose list cannot reach another year (the
// frames' near-term agenda) gets the frames' label.
export function formatAgendaDay(
  d: Date,
  timeZone?: string,
  now?: Date,
): string {
  const weekday = cachedFormatter({ weekday: 'short' }, timeZone, 'agendaday')
    .format(d)
    .replace(/\.$/, '')
  // Zeros stripped rather than asked for: en-GB pads the month to two digits
  // under `month: 'numeric'` as well as `'2-digit'` (10 September formats as
  // "10/09"), so "10.9" is not a format option — it is this.
  const [day, month] = cachedFormatter(
    { day: 'numeric', month: 'numeric' },
    timeZone,
    'agendadm',
  )
    .format(d)
    .split('/')
    .map((part) => String(Number(part)))
  // Compared through dayKey so "which year is this in" is asked in the
  // viewer's zone, like every other date question here — on 1 January a
  // UTC-keyed comparison puts half the world's today in last year.
  const year = dayKey(d, timeZone).slice(0, 4)
  const suffix =
    now && year !== dayKey(now, timeZone).slice(0, 4) ? `.${year.slice(2)}` : ''
  return `${weekday} ${day}.${month}${suffix}`
}

// What the undated group's gutter says. Events reach it because the record
// carried no `startsAt` at all, which is a real state in this index — the
// grid's sections fold them into "Upcoming", where they are invisible among
// dated ones; a day-keyed list has to name them.
export const AGENDA_UNDATED = 'Date TBC'

/**
 * An event list as consecutive days, for the agenda layout.
 *
 * Order is the caller's, both between groups and inside them: every list
 * that reaches this is already sorted the way its page promises (the saved
 * list is soonest-first), and re-sorting here would quietly overrule that.
 * Grouping is by key rather than by run, though, so a list that revisits a
 * day it has already left folds back into the first group instead of
 * printing the same date twice.
 *
 * The undated group is always last, wherever its events sat in the input —
 * a date-less row in the middle of a dated run reads as a gap in the dates,
 * not as a group of its own.
 *
 * `now` only reaches the labels: it is what lets a day outside the current
 * year say so (see formatAgendaDay), and it changes no grouping.
 */
export function agendaDays(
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
        label: formatAgendaDay(starts, timeZone, now),
        items: [event],
      })
    }
  }
  const days = [...byKey.values()]
  if (undated.length) {
    days.push({ key: '', label: AGENDA_UNDATED, items: undated })
  }
  return days
}

/**
 * A list reordered so an agenda of it opens on what is coming, not on what
 * has been (VEN-1032).
 *
 * agendaDays keeps the caller's order on purpose, and the Saved page's
 * order is ascending by start — so without this a viewer with any history
 * opens on the oldest event they ever saved, with tonight's below the fold.
 * The card grid never showed that because whenSections bucketed "Earlier"
 * last whatever the input order was; a day-keyed list has nowhere to put it
 * but where the sort left it.
 *
 * So this is whenSections' section order, flattened: today, this week,
 * upcoming, then everything already past. Within each, groupByWhen's order:
 * the caller's, except the past, which runs most recent first.
 *
 * Undated events ride in the "upcoming" bucket, the way groupByWhen puts
 * them; agendaDays then lifts them into their own trailing group.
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
// everything further out (undated events included), and already-started
// days. Day keys instead of millisecond arithmetic keep DST transitions
// from shifting events across section boundaries.
//
// The past runs most recent first, the opposite of the others: those lead with
// what is coming up next, and this one with what only just happened.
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

// The lexicon encodes status as `...#scheduled` etc. Only the default
// confirmed state stays quiet; planned/cancelled/postponed/rescheduled are
// information the viewer needs.
export function eventStatusNote(status: string | undefined): string | null {
  if (!status) return null
  const note = status.split('#').pop()
  if (!note || note === 'scheduled') return null
  return note
}

// Chip palette read off the "Genres, Artforms & Topics" block of the
// Riso-Style frames (node 282-4983) by sampling the rendered pixels, not by
// eye. The inks come in pairs — a saturated one and a greyed "alt" of the same
// hue — which is what gives a long tag list its printed look; keeping both
// members of each pair is the point, so don't collapse them as near
// duplicates. Full literal class strings so the Tailwind scanner picks them up.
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

// Venue/locality accents. These are the chip inks again rather than a second
// palette: on the light paper an accent is coloured *text*, so it has to be a
// dark ink to stay readable. The theme's previous accents were mid-tone
// colours picked for a near-black background — #d9b40b on #fafafa is about
// 1.8:1 — so they could not survive the inversion.
// Dark mode needs the reverse, hence a pale ink for each.
export const VENUE_ACCENT_CLASSES: readonly string[] = [
  'text-[#064bac] dark:text-[#7fb0f5]',
  'text-[#8506ac] dark:text-[#cf8df0]',
  'text-[#a72d78] dark:text-[#e68fc4]',
  'text-[#005a61] dark:text-[#5cc4cc]',
  'text-[#004d33] dark:text-[#66c9a3]',
  'text-[#613800] dark:text-[#d9a866]',
]

// The geometry every interest chip shares — the pressable one on the feed and
// /welcome, and the linked one in the saved-picks row. This is TagChip at a
// larger size, so it takes the same `rounded-chip` corner: the Riso-Style
// frames print the "Genres, Artforms & Topics" row as hard-cornered blocks,
// not pills (it was `rounded-full` under the old dark theme, hence the former
// TAG_PILL_CLASS name).
//
// Shared so the wrap cannot drop out of one copy: a tag is free-form text up
// to MAX_INTEREST_LENGTH with no break opportunity of its own, and these sit
// in a wrapping flex row where an unbreakable token is also the item's
// minimum width (VEN-990).
export const TAG_CHIP_LG_CLASS =
  'rounded-chip px-3 py-1 text-sm font-normal wrap-anywhere'

// The one way an outbound URL is shown: the icon, then the link's own text —
// which is the raw URL whenever the record carries no title for it. Shared so
// the wrap cannot drop out of one copy: the two were byte-identical before,
// and a URL is a single unbreakable token to the line breaker (VEN-990).
//
// `wrap-anywhere`, not `break-words`: the text is a flex item here, and
// `overflow-wrap: anywhere` is the one that also shrinks min-content, so a
// long URL wraps inside the row instead of widening it.
export const EXTERNAL_LINK_CLASS =
  'inline-flex items-center gap-2 wrap-anywhere text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground'

// The glyph's geometry alone — also the credit glyph on the event page,
// which shares the icon's size but deliberately not its colour.
export const EXTERNAL_LINK_GLYPH_CLASS = 'size-4 shrink-0'

// The ↗ inside that link. Its colour is stated here rather than inherited:
// through currentColor the icon takes the link's text-foreground/85, which
// follows whatever ink the viewer chose — and the frames print this arrow in
// their fixed red regardless of the ink (VEN-1044; --highlight in
// styles.css). Not part of EXTERNAL_LINK_CLASS, because that class also
// colours the *text*, which does follow the ink.
export const EXTERNAL_LINK_ICON_CLASS = `${EXTERNAL_LINK_GLYPH_CLASS} text-highlight`

// How a *site* link is written, where a ticket link prints its raw URL: the
// Location Page frame spells the venue's site as its bare domain
// ("larryscorner.nu ↗"), and a path or query on that line would be the href
// repeated, not information (VEN-1075). The href keeps the full URL; only
// the text is folded, through the same bareHost rule the markdown
// link-misdirection check compares with. The fallback returns the input:
// the callers gate on safeHref, so an unparseable value here means the gate
// changed, and printing it is the visible version of that bug.
export function siteLabel(url: string): string {
  try {
    return bareHost(new URL(url).hostname)
  } catch {
    return url
  }
}

// A name that is also a link, as the event page uses it twice (VEN-1055):
// the place beside the date, which opens a map, and the account that ends
// the "Event listed by" credit, which opens its page. Both sit in a line of
// text beside names that are *not* links — the credited venue, the date —
// so the underline rests rather than waiting for a hover that a touch screen
// never sends, and it darkens on hover instead of appearing there. Shared so
// those two cannot drift; each caller adds its own weight and colour.
//
// `wrap-anywhere` because both labels come straight off a record with no cap
// (see layout-overflow.test.ts, which is lent this constant).
export const NAME_LINK_CLASS =
  'wrap-anywhere underline decoration-foreground/30 underline-offset-4 transition hover:decoration-foreground'

// The quieter link register: the event page's [ map ] link, and the credit's
// "Venue page" fallback — the link it shows when neither the sidecar nor the
// appview names the publisher. (The credit's usual ending, the account name,
// is emphasised rather than muted; it takes NAME_LINK_CLASS above.)
// Shared for the reason EXTERNAL_LINK_CLASS is — two spellings of one
// affordance drift — but deliberately not that constant: this one is muted,
// keeps its underline for hover, and carries no icon gap.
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
// reads as a chip. An inset ring so the outline adds nothing to its size.
// TAG_CHIP_CLASSES stays so the coloured chips can come back by returning
// `pick(TAG_CHIP_CLASSES, tag)` here.
export function tagChipClass(_tag: string): string {
  return 'bg-surface text-foreground inset-ring inset-ring-border'
}

export function venueAccentClass(venue: string): string {
  return pick(VENUE_ACCENT_CLASSES, venue)
}

const SAFE_CID = /^[a-z0-9]+$/i

export type ImageVariant = 'feed_thumbnail' | 'feed_fullsize'

// Blob CDN URL for the event's cover image (parsed from the record's
// media[]). cdn.bsky.app resolves the DID to its PDS and serves any public
// blob by (did, cid), so no per-repo PDS resolution is needed here. The CDN
// wants the DID's colons literal, so both pieces are charset-validated
// instead of percent-encoded — neither set admits a path separator, literal
// or percent-encoded.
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
// Recalibrated by VEN-1065, because what the floor is measured against has
// changed. VEN-1046 set it at 1/6 — a 6:1 letterbox, ~110px of prose in the
// narrow column at the breakpoint, about four lines — on the reasoning that
// a refusal cost the reader nothing, so the only job was to stop a declared
// 2000×10 (a record's aspectRatio is unbounded input; toDimension takes it
// at its word) from capping the description to nothing. In those terms the
// honest floor was "never fewer than one line", which is what the measured
// clamp it replaced had.
//
// A refusal now buys the fixed cap instead (descriptionClip), so the
// question is no longer "is this a strip" but "is this row worth having in
// place of 32rem". The cover column is ~670px from lg up, so 2:1 is ~334px
// of prose — about twelve lines against the fixed cap's nineteen, which is
// the same order; 3:1 is eight and 6:1 is four, which are not. Everything a
// camera produces clears it (16:9 is 0.56), so what drops to the fixed cap
// is banners and letterboxes — and they lose nothing by it, since the cut
// carries the same fade and the same Read more either way.
//
// One floor for both kinds of cover, declared and measured alike. A
// fallback promoted on load (coverWithLoadedSize) is the reason this needed
// revisiting — press photos are far flatter than posters, so the old floor
// let a 3:1 publicity shot take a nineteen-line cap down to eight the
// moment it painted — but nothing about the argument above is particular to
// a learned size, and a second constant for them would claim otherwise.
//
// What it does NOT buy is a promotion that can only ever lengthen the
// prose. That would need ~0.77 (512 ÷ 670), which excludes 3:2 and 16:9 —
// every shape a press photo actually comes in, including the 2000×1334 the
// issue was reported against, so the fallbacks would be right back on the
// fixed cap and VEN-1065's own event unfixed. At 2:1 the promotion can
// still cost a few lines at the narrow end of the range (a 3:2 hero is
// ~446px against 512 at a 1024px window, about two and a half), and it
// stops costing anything at all past ~1180px, where the column has grown
// enough that the row is the taller of the two. That trade is deliberate:
// the row cap's cut lands on the cover's own bottom edge, which is the
// whole reason it is the better cap, and two lines is the price. Eight or
// four, which is what the old floor allowed, is not.
const FLATTEST_CAPPING_COVER = 1 / 2

/**
 * Whether a cover can carry the event description's cap (VEN-1046).
 *
 * The cap is the height of the grid row this cover sits in, so it only
 * works while the cover *reserves* that height before its bytes arrive —
 * which is the intrinsic aspect ratio the width and height attributes give
 * it. A cover without them is 0px tall until it loads, and a description
 * capped to one would be clipped to nothing for the length of the load —
 * permanently if the request hangs rather than errors, since only an error
 * steps on to the next candidate.
 *
 * Both kinds in eventCoverCandidates can be that cover: the record's own
 * image carries dimensions only when it declared an aspectRatio (toImage),
 * and the artist-image fallbacks behind it are published as a bare path
 * with no dimensions at all. A refusal here is no longer the end of the
 * cap, though — it falls through to the fixed one (see descriptionClip),
 * which is what VEN-1065 was: an event with no record image at all, whose
 * hero is an artist-image fallback, ran its 5,000-character programme down
 * the page with no Read more at all.
 *
 * And it is no longer the last word on a fallback either. What a cover
 * lacks is a *declaration*, not a size: the browser knows the size exactly
 * once it holds the bytes, so a fallback joins the row cap by being
 * measured on load rather than by declaring up front — see
 * coverWithLoadedSize, whose output is what this is asked about. The fixed
 * cap is then what holds for the length of the load, which is the one
 * window in which nothing can reserve that height.
 */
export function coverCanCap(cover: EventCover | undefined): boolean {
  if (!cover?.width || !cover.height) return false
  return cover.height / cover.width >= FLATTEST_CAPPING_COVER
}

/**
 * The size a cover's own bytes turned out to be, tagged with the candidate
 * it was read off (VEN-1065).
 *
 * Tagged because the index moves under it: a cover that fails to load steps
 * the route down to the next candidate, and carrying the dead image's
 * dimensions over to its replacement would cap the description to a row
 * height no element on the page has. Tagging makes that mismatch
 * unrepresentable rather than something each `coverIndex` write has to
 * remember to clear.
 */
export type LoadedCoverSize = { index: number; width: number; height: number }

/**
 * What a loaded cover element adds to what the route already holds, or null
 * when it adds nothing (VEN-1065).
 *
 * Null covers every case in which there is no state to write, because the
 * caller asks no finer question than that:
 *
 *  - The cover already declares both dimensions, so it has reserved its
 *    height all along and its natural size can only agree with the row it
 *    is already sizing. (A *partial* declaration is worth replacing: neither
 *    attribute alone gives the element an aspect ratio, so that cover
 *    reserved nothing either.)
 *  - The element reports 0 for either dimension, which is not a
 *    measurement — `naturalWidth` is 0 on an image the browser could not
 *    decode. A 0 would fail coverCanCap anyway, so it is dropped here
 *    rather than stored as a size that cannot cap.
 *  - `loaded` already says exactly this, which is the overlap between the
 *    two ways a size arrives: the element's `load` event, and the mount
 *    check that exists because a hero finishing before hydration fired that
 *    event into a document with no listener on it and React replays no such
 *    thing. Both can fire for one load, and only the first is a change.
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
 * The cover as the layout now knows it: the candidate, plus whatever its
 * load taught us about a size it never declared (VEN-1065).
 *
 * One object for both jobs — what gets rendered and what the cap is decided
 * from — because eventCoverCandidates' contract is that a candidate's
 * metadata never describes a different image than the one on screen, and a
 * learned size is metadata like any other. Handing the width and height
 * back to the element also keeps the reservation true for any later layout
 * of the same hero, where "it is already loaded" is not something CSS can
 * be told.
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
 * Which cap is holding an event description back (VEN-1065).
 *
 *  - `'cover'` — the row-height cap of VEN-1046: the description stops on
 *    the cover's bottom edge. The better of the two whenever it is
 *    available, because the cut lands on a line the design already draws,
 *    and the only one that reshapes the body (see eventDetailCells).
 *  - `'height'` — a fixed height instead, for prose with no cover to take
 *    one from. Everything a reader sees is the same: the same fade over the
 *    foot of the passage, the same Read more under it.
 *  - `'none'` — no clip at all.
 */
export type DescriptionClip = 'none' | 'cover' | 'height'

/**
 * Which of those applies right now (VEN-1065).
 *
 * The fallback exists because the alternative turned out not to be free.
 * VEN-1046 reasoned that a cover `coverCanCap` refuses "costs the reader
 * nothing", the prose simply running its full height as it had before
 * VEN-1037. For the Fylkingen festival listing that was a wall of text past
 * the foot of the image and on down the page — so "no cover to measure"
 * now picks a cap rather than abandoning one.
 *
 * Three ways in, and the fixed cap covers all of them: a cover that
 * declares no dimensions to reserve a row height with — an artist-image
 * fallback, or a record image published without an aspectRatio — an event
 * with no cover at all, and a cover flatter than FLATTEST_CAPPING_COVER,
 * where the row cap would have been worth less than the fixed one and is
 * now the fixed one.
 *
 * Only the middle one is permanent. Pass `cover` through
 * coverWithLoadedSize and the first case lasts the length of the load: the
 * fixed cap ships in the server's frame, where nothing can know a size, and
 * the row cap takes over the moment the bytes make that height real.
 *
 * That hand-over moves the page, and more than the image does. A hero that
 * reserved no height goes 0px → full height on its own load whatever the
 * cap is doing, so the prose and the cover cost nothing extra; the facts
 * and the lineup, though, change grid rows with the body's shape
 * (eventDetailCells), which the image's load alone would not have moved —
 * roughly a row gap, a frame after the hero paints. Accepted rather than
 * free: a fallback hero is otherwise shut out of the row cap for good,
 * which is the bug, and a cut on the cover's own bottom edge is the whole
 * reason that cap is the better one. The promotion deliberately does not
 * also release `fits`, which would reshape the body twice for prose that
 * fits either cap — see measureCover in the route.
 *
 * `fits` and `expanded` are the two ways out, and they are the route's
 * state rather than this function's: a clip measured to hide nothing should
 * not be shaping the body (see `fits` there), and a reader who pressed Read
 * more has said so.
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
 * What a capped description's own geometry says about the clip: whether it
 * is hiding anything, or null where there is no clip in effect to have a
 * verdict about (VEN-1046).
 *
 * That null is the whole reason this is a decision and not a comparison.
 * Every class applying the cap is `lg:`-prefixed, so below that breakpoint
 * the box clips nothing and `scrollHeight === clientHeight` means "no clip",
 * not "the prose fits" — reported as a verdict it would latch the route's
 * one-way `fits` and switch the cap off for the rest of the page: load a
 * phone-width window, widen it past lg, and the description would never be
 * capped again. Asked of the box's own computed overflow rather than through
 * a matchMedia, so there is no second copy of `lg` to fall out of step with
 * the classes that are the actual condition.
 */
export function clipVerdict(box: {
  overflowY: string
  scrollHeight: number
  clientHeight: number
}): boolean | null {
  if (box.overflowY !== 'hidden') return null
  // A pixel of slack, because a fractional line height rounds the scroll
  // height up past the client height in a box that is hiding nothing.
  return box.scrollHeight > box.clientHeight + 1
}

/**
 * Whether a clip verdict can be the cap's last word (VEN-1046).
 *
 * No measurement can take the route's `fits` back, so "the prose fits" is
 * final by construction: measure it against a fallback face and switch the
 * cap off, and the webfont swapping in under `font-display: swap` can only
 * make the prose taller — with the cap off there is nothing left observing
 * it to notice. So that direction waits for the real face. "It overflows"
 * costs nothing to report early: it leaves `fits` exactly where it already
 * was, and a swap can only be re-measured while the cap is still on.
 *
 * One thing does release it, and it is not a measurement: a step down the
 * candidate chain, which retires the cover the verdict was about rather
 * than contradicting the verdict. The new candidate's cap is then measured
 * from scratch, by this same rule.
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
 * `overflow: hidden` takes the scrollbar away but not the scrollport: tab to
 * a markdown link below the cut, or find-in-page a word that was clipped,
 * and the UA scrolls the box to it — and because a reader cannot scroll a
 * hidden box back by hand, the top of the description is then gone for good,
 * with "Read more" still sitting there offering to reveal it. A non-zero
 * scrollTop is the whole signal, since nothing a reader can do scrolls this
 * box, and the answer is the caller's cue to expand: fully open is where
 * whatever was scrolled to wanted to be.
 */
export function recoverClippedScroll(box: { scrollTop: number }): boolean {
  if (box.scrollTop === 0) return false
  box.scrollTop = 0
  return true
}

// venuecms extras sidecars store artist images as site-relative media paths
// ("sites/<siteId>/media/<file>"), not URLs. venuecms serves every site's
// media at www.venuecms.com/media/<path> (immutable CDN responses), so those
// paths resolve here at display time — indexed events render without a
// re-ingest. The charset admits no '%', '..' segment, or empty segment, so
// nothing can escape the /media/ prefix; unrecognized relative shapes stay
// dropped. A crafted path from a non-venuecms repo merely points at a
// venuecms-hosted image, which is no more than any absolute URL can do.
const VENUECMS_MEDIA_PATH =
  /^sites\/[A-Za-z0-9_-]+\/media(?:\/(?!\.+(?:\/|$))[A-Za-z0-9._-]+)+$/

function artistImageUrl(image: string | undefined): string | undefined {
  // An absolute URL is published as-is, and in practice every one of them
  // points at app.venuecms.com/api/v2/media/, whose responses a browser will
  // not paint cross-origin. proxiedMediaHref swaps those for the same path on
  // this origin, where the proxy route serves them; anything else is left
  // exactly as published (see lib/media/url.ts).
  const direct = safeHref(image)
  if (direct) return proxiedMediaHref(direct)
  if (!image || !VENUECMS_MEDIA_PATH.test(image)) return undefined
  return `https://www.venuecms.com/media/${image}`
}

// Cover candidates in preference order: the record's own media[] cover via
// the blob CDN, then artist images from the extras sidecar. Each candidate
// carries its own metadata so alt/dimensions never describe a different
// image than the one rendered; callers step down the list on load errors.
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
 * tick (VEN-1032). One rule, because the card and the agenda both draw it
 * and two copies drifted within an hour of being written — the card said
 * "Stora scenen" where the agenda said "Inkonst" for the same event.
 *
 * Three sources, best first:
 *
 *  1. `event.venueName` — the VenueCMS sidecar's (VEN-1027). Per *event*,
 *     and it names the venue that actually put the event on. Above the
 *     publisher's own name precisely because the publisher is often not the
 *     venue: a VenueCMS site with no atproto account publishes through the
 *     shared venuecms.com identity, so ranking the repo first would title
 *     every one of those events with the aggregator's name and undo what
 *     VEN-1027 is for.
 *  2. `claimedName` — the publishing repo's own name out of its presence
 *     record. The venue saying what it is called, with its own key — right
 *     whenever the repo *is* the venue, which is every publisher that is
 *     not an aggregator.
 *  3. `locationLabel(event.locations)` — the *room*. A venue books rooms it
 *     does not own, so this is the weakest of the three and the one that is
 *     usually there.
 *
 * `verified` is narrower than "the publisher claimed a page", and that is
 * the whole point of it. The tick vouches for the repo that published the
 * record, so it may only appear when the line printed *is* that repo's own
 * claimed name. Two cases it therefore refuses:
 *
 *  - a claim with no name of its own (a url or a description alone is a
 *    valid presence record), where the line falls through to a room and a
 *    tick would be vouching for an address;
 *  - a sidecar-named event from a claimed aggregator, where the line names
 *    a venue nobody verified — "FRIM" is not venuecms.com, and a tick there
 *    would transfer the aggregator's claim to whichever of its sites the
 *    event belongs to.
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
    // `label === claimedName` and not merely "claimedName is a string": it
    // is the printed line that the tick is read against, so the test has to
    // be about the line.
    verified: typeof claimedName === 'string' && label === claimedName,
  }
}

// An EventLocation as one full postal line, in postal order. The longest of
// this module's location formatters and one of two per-entry ones — the
// other is addressRows, directly below, which prints the same fields as the
// event page's stacked block: locationLabel folds the whole array down to a
// short card caption, and events/text.ts returns the fields a search
// indexes.
//
// `name` leads because for a venue it is the part a geocoder resolves best
// ("Fylkingen, Torkel Knutssonsgatan 2"), and this string is load-bearing
// beyond display — it is exactly what a map link sends as its `?q=`, so the
// text the viewer reads and the place the link opens cannot drift apart
// (VEN-1005).
export function addressText(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

// The same fields as the frame's stacked block (VEN-1044): the street on
// its own line, then the town with its code beside it ("stockholm 118 50"),
// then whatever the record says past the town. The name is deliberately not
// a row — it is the block's bold heading, and the joined line above
// repeats it only because a geocoder wants it first.
//
// Kept beside addressText so the two spellings of one entry are added to
// together: a field that reaches the map's `?q=` but never prints — or
// prints but never reaches the map — is the drift VEN-1005 closed.
//
// Trimmed before the emptiness checks, where addressText can stay verbatim:
// a whitespace-only field costs the joined line nothing but a stray comma,
// but up here it would print as a visibly blank row.
export function addressRows(l: EventLocation): string[] {
  const part = (v: string | undefined) => v?.trim() ?? ''
  const join = (vals: string[], sep: string) =>
    vals.filter((v) => v !== '').join(sep)
  const town = join([part(l.locality), part(l.postalCode)], ' ')
  const rest = join([part(l.region), part(l.country)], ', ')
  return [part(l.street), town, rest].filter((row) => row !== '')
}

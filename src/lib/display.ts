import { isDid, safeHref } from '#/lib/url'
import type { EventLocation, VenueEvent } from '#/lib/events/types'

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

export function formatDateLine(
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
    .toUpperCase()
}

function formatTime(d: Date, timeZone?: string): string {
  return cachedFormatter(
    { hour: '2-digit', minute: '2-digit', hour12: false },
    timeZone,
    'time',
  ).format(d)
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
  today: VenueEvent[]
  thisWeek: VenueEvent[]
  later: VenueEvent[]
  past: VenueEvent[]
}

export type WhenSection = { title: string; items: VenueEvent[] }

// The canonical section list for every event-grid page (home, feed, venue):
// fixed titles in fixed order with empty buckets dropped, so a renamed or
// added bucket can never drift between routes.
export function whenSections(
  events: VenueEvent[],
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

// Buckets by calendar day in the given zone: today, the following 7 days,
// everything further out (undated events included), and already-started
// days. Day keys instead of millisecond arithmetic keep DST transitions
// from shifting events across section boundaries.
export function groupByWhen(
  events: VenueEvent[],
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
export const VENUE_ACCENT_CLASSES: readonly string[] = [
  'text-[#064bac]',
  'text-[#8506ac]',
  'text-[#a72d78]',
  'text-[#005a61]',
  'text-[#004d33]',
  'text-[#613800]',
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
  'rounded-chip px-3 py-1 text-sm font-semibold wrap-anywhere'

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

export function tagChipClass(tag: string): string {
  return pick(TAG_CHIP_CLASSES, tag)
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
  event: VenueEvent,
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
  const direct = safeHref(image)
  if (direct) return direct
  if (!image || !VENUECMS_MEDIA_PATH.test(image)) return undefined
  return `https://www.venuecms.com/media/${image}`
}

// Cover candidates in preference order: the record's own media[] cover via
// the blob CDN, then artist images from the extras sidecar. Each candidate
// carries its own metadata so alt/dimensions never describe a different
// image than the one rendered; callers step down the list on load errors.
export function eventCoverCandidates(
  event: VenueEvent,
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

// An EventLocation as one full postal line, in postal order. The longest of
// this module's three location formatters and the only per-entry one:
// locationLabel folds the whole array down to a short card caption, and
// events/text.ts returns the fields a search indexes.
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

import { locationLabel } from '@onandon/events-core/events/location'
import { translate } from '#/lib/i18n/translate'
import { mediaHref } from '#/lib/media/url'
import { bareHost, isDid, safeHref } from '#/lib/url'
import {
  dayKey,
  formatAgendaDay,
  parseDate,
} from '@onandon/events-core/display/datetime'
import { eventStatusSlug } from '@onandon/events-core/display/event'
import type { Locale } from '#/lib/i18n/locales'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { CardEvent, EventLocation } from '#/lib/events/types'

export {
  dayKey,
  formatAgendaDay,
  formatClock,
  formatDateLine,
  formatDateTitle,
  formatEndTime,
  formatTimeRange,
} from '@onandon/events-core/display/datetime'
export { venueLine } from '@onandon/events-core/display/event'
export type { VenueLine } from '@onandon/events-core/display/event'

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
  // Annotated, or the literal widens `titleKey` to `string`.
  const sections: WhenSection[] = [
    { titleKey: 'when.today', items: groups.today },
    { titleKey: 'when.thisWeek', items: groups.thisWeek },
    { titleKey: 'when.upcoming', items: groups.later },
    { titleKey: 'when.earlier', items: groups.past },
  ]
  return sections.filter((s) => s.items.length > 0)
}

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

export type AgendaDay = { key: string; label: string; items: CardEvent[] }

export const AGENDA_UNDATED_KEY = 'when.dateTbc' as const

/** Grouped by key, not by run, so a revisited day folds back into its first group. */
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

/** Flattened rather than re-bucketed, so a day straddling two sections folds into one. */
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

// Day keys, not millisecond arithmetic, so DST can't shift an event across sections.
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
  const note = eventStatusSlug(status)
  if (note === null) return null
  const key = STATUS_KEYS.get(note)
  return key === undefined ? note : translate(locale, key)
}

// Full literal class strings so the Tailwind scanner finds them.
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

export const VENUE_ACCENT_CLASSES: readonly string[] = [
  'text-[#064bac] dark:text-[#7fb0f5]',
  'text-[#8506ac] dark:text-[#cf8df0]',
  'text-[#a72d78] dark:text-[#e68fc4]',
  'text-[#005a61] dark:text-[#5cc4cc]',
  'text-[#004d33] dark:text-[#66c9a3]',
  'text-[#613800] dark:text-[#d9a866]',
]

// An unbreakable tag sets the flex item's minimum width.
export const TAG_CHIP_LG_CLASS =
  'rounded-chip px-3 py-1 text-sm font-normal wrap-anywhere'

// `wrap-anywhere`, not `break-words`: only it shrinks min-content.
export const EXTERNAL_LINK_CLASS =
  'inline-flex items-center gap-2 wrap-anywhere text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground'

export const EXTERNAL_LINK_GLYPH_CLASS = 'size-4 shrink-0'

// The colour is stated rather than inherited: the frames print this arrow in
// their fixed red whatever ink the viewer chose.
export const EXTERNAL_LINK_ICON_CLASS = `${EXTERNAL_LINK_GLYPH_CLASS} text-highlight`

export function siteLabel(url: string): string {
  try {
    return bareHost(new URL(url).hostname)
  } catch {
    return url
  }
}

export const NAME_LINK_CLASS =
  'wrap-anywhere underline decoration-foreground/30 underline-offset-4 transition hover:decoration-foreground'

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

// Plain white for now; return `pick(TAG_CHIP_CLASSES, tag)` to bring colour back.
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

// Height ÷ width.
const FLATTEST_CAPPING_COVER = 1 / 2

/** Only a cover with declared dimensions can reserve its row height before loading. */
export function coverCanCap(cover: EventCover | undefined): boolean {
  if (!cover?.width || !cover.height) return false
  return cover.height / cover.width >= FLATTEST_CAPPING_COVER
}

export type LoadedCoverSize = { index: number; width: number; height: number }

/** `naturalWidth` is 0 on an image that failed to decode. */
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

/** Deliberately never releases `fits`. */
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

/** Every class applying the cap is `lg:`-prefixed, so below that there is no clip. */
export function clipVerdict(box: {
  overflowY: string
  scrollHeight: number
  clientHeight: number
}): boolean | null {
  if (box.overflowY !== 'hidden') return null
  // A fractional line height can round scrollHeight up past clientHeight.
  return box.scrollHeight > box.clientHeight + 1
}

/** "It fits" waits for the real font, which can only make prose taller. */
export function clipVerdictIsFinal(
  verdict: boolean,
  fontsReady: boolean,
): boolean {
  return verdict || fontsReady
}

/** Find-in-page can scroll an `overflow: hidden` box with no way back. */
export function recoverClippedScroll(box: { scrollTop: number }): boolean {
  if (box.scrollTop === 0) return false
  box.scrollTop = 0
  return true
}

// The charset admits no '%', '..' or empty segment, so nothing escapes the prefix.
const VENUECMS_MEDIA_PATH =
  /^sites\/[A-Za-z0-9_-]+\/media(?:\/(?!\.+(?:\/|$))[A-Za-z0-9._-]+)+$/

function artistImageUrl(image: string | undefined): string | undefined {
  // These won't paint cross-origin; mediaHref swaps in the API's proxy.
  const direct = safeHref(image)
  if (direct) return mediaHref(direct)
  if (!image || !VENUECMS_MEDIA_PATH.test(image)) return undefined
  return `https://www.venuecms.com/media/${image}`
}

// Each candidate carries its own alt and dimensions; callers step down on load errors.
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

export { locationLabel }

/** Distinguishes a claim made under no name from a publisher the map doesn't know. */
export function claimedNameFor(
  claimedNames: ReadonlyMap<string, string | null> | undefined,
  did: string,
): string | null | undefined {
  return claimedNames?.has(did) ? (claimedNames.get(did) ?? null) : undefined
}

// Exactly what a map link sends as `?q=`.
export function addressText(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

// Trimmed first, unlike addressText: a whitespace-only field would print a blank row.
export function addressRows(l: EventLocation): string[] {
  const part = (v: string | undefined) => v?.trim() ?? ''
  const join = (vals: string[], sep: string) =>
    vals.filter((v) => v !== '').join(sep)
  const town = join([part(l.locality), part(l.postalCode)], ' ')
  const rest = join([part(l.region), part(l.country)], ', ')
  return [part(l.street), town, rest].filter((row) => row !== '')
}

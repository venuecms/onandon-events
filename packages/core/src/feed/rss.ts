import { BRAND_NAME } from '../brand.ts'
import { formatDateLine, formatTimeRange } from '../display/datetime.ts'
import { eventStatusSlug, venueLine } from '../display/event.ts'
import { DEFAULT_LOCALE } from '../i18n/locales.ts'
import { DAY_MS, hasTimeOfDay, hasZoneDesignator } from '../events/parse.ts'
import { markdownToPlainText } from '../markdown.ts'
import type { CardEvent, VenueEvent } from '../events/types.ts'

export type RssEvent = CardEvent &
  Partial<Pick<VenueEvent, 'description' | 'descriptionFacets'>>

export type RssOptions = {
  origin: string
  // For the atom:link rel="self" a validator wants.
  selfUrl: string
  nowMs: number
  // By DID: absent for no claimed page, null for a page claimed under no name
  // of its own — the distinction venueLine reads.
  claimedNames?: ReadonlyMap<string, string | null>
}

export function rssDate(value: string | number | undefined): string | null {
  if (value === undefined) return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toUTCString()
}

// The control-character strip is not cosmetic: XML 1.0 admits no C0 control
// but tab, newline and return, and one stray 0x0c makes the document non-XML.
export function xmlEscape(text: string): string {
  return stripControls(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// Not a character class, which eslint refuses. Vertical tab and form feed
// become newlines: a soft break pasted from a word processor arrives as one.
function stripControls(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 0x0b || code === 0x0c) {
      out += '\n'
      continue
    }
    if (code < 0x20 && ch !== '\t' && ch !== '\n' && ch !== '\r') continue
    if (code === 0xfffe || code === 0xffff) continue
    out += ch
  }
  return out
}

/**
 * Wall clock plus the offset the record pinned ("20:00 UTC-04:00"); no zone
 * prints the clock alone, since claiming UTC would invent a fact.
 */
export function eventWhenText(event: RssEvent): string | null {
  const start = stampOf(event.startsAt)
  if (!start) return null
  const end = rangeEnd(event, start)
  if (!end) return clockLine(start)
  if (end.day !== start.day) {
    return `${clockLine(start)} – ${clockLine(end)}`
  }
  // The times share one label only when the record wrote them in the same zone.
  if (start.time && end.time && end.label === start.label) {
    return `${start.day}, ${start.time}–${end.time}${start.label}`
  }
  return clockLine(start)
}

type Stamp = { day: string; time: string | null; label: string; ms: number }

function clockLine(stamp: Stamp): string {
  return stamp.time ? `${stamp.day}, ${stamp.time}${stamp.label}` : stamp.day
}

function stampOf(value: string | undefined): Stamp | null {
  const normalized = normalizeZoneless(value)
  if (normalized === undefined) return null
  const ms = Date.parse(normalized)
  if (!Number.isFinite(ms)) return null
  const offset = zoneOffsetMinutes(value)
  // Intl has no fixed-offset zone, so format in UTC off an instant shifted by
  // the record's own offset.
  const shifted = new Date(ms + (offset ?? 0) * 60_000)
  // Out of Date's range: lose this date line rather than throw for the feed.
  if (Number.isNaN(shifted.getTime())) return null
  const local = shifted.toISOString()
  // DEFAULT_LOCALE: the feed is cached publicly, so a per-request language
  // would be served to every other subscriber.
  const day = formatDateLine(DEFAULT_LOCALE, local, 'UTC')
  if (!day) return null
  return {
    day,
    time: hasTimeOfDay(value)
      ? formatTimeRange(DEFAULT_LOCALE, local, undefined, 'UTC')
      : null,
    label: zoneLabel(offset),
    ms,
  }
}

function zoneOffsetMinutes(value: string | undefined): number | null {
  if (!hasZoneDesignator(value) || value === undefined) return null
  const offset = /([+-])(\d{2}):?(\d{2})$/.exec(value)
  if (!offset) return 0 // the Zulu marker, either case
  const minutes = Number(offset[2]) * 60 + Number(offset[3])
  return offset[1] === '-' ? -minutes : minutes
}

function zoneLabel(offset: number | null): string {
  if (offset === null) return ''
  if (offset === 0) return ' UTC'
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const minutes = String(abs % 60).padStart(2, '0')
  return ` UTC${sign}${hours}:${minutes}`
}

// Drops an end not after the start, and an end within a day of a bare-date
// side, since iCal writes an event "on the 10th" as ending on the 11th.
function rangeEnd(event: RssEvent, start: Stamp): Stamp | null {
  const end = stampOf(event.endsAt)
  if (!end || !(end.ms > start.ms)) return null
  const allDay = !hasTimeOfDay(event.endsAt) || !hasTimeOfDay(event.startsAt)
  if (allDay && end.ms - start.ms <= DAY_MS) return null
  return end
}

// A zoneless timed date reads as UTC so the wall clock written is the one printed.
function normalizeZoneless(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (!hasTimeOfDay(value) || hasZoneDesignator(value)) return value
  return `${value}Z`
}

// Paragraphs of flattened markdown rather than rendered markup: a reader
// should not be handed half-trusted HTML from someone else's PDS.
function itemDescription(event: RssEvent, opts: RssOptions): string | null {
  const prose = event.description
    ? markdownToPlainText(event.description, event.descriptionFacets)
    : ''
  const claimed = opts.claimedNames?.get(event.did)
  const parts = [
    // The bare slug, not a translated note: the English catalog spells each
    // status as its slug, which apps/web's display.test.ts holds together.
    eventStatusSlug(event.status)?.toUpperCase() ?? null,
    eventWhenText(event),
    venueLine(event, claimed).label,
    prose ? prose : null,
  ].filter((part): part is string => part !== null && part.length > 0)
  if (parts.length === 0) return null
  return parts
    .map((part) => `<p>${xmlEscape(part).replaceAll('\n', '<br />')}</p>`)
    .join('')
}

function itemLines(event: RssEvent, opts: RssOptions): string[] {
  // Also the guid: stable across collection variants, so an item never arrives twice.
  const link = `${opts.origin}/events/${event.did}/${event.rkey}`
  const lines = [
    '    <item>',
    `      <title>${xmlEscape(event.name)}</title>`,
    `      <link>${xmlEscape(link)}</link>`,
    `      <guid isPermaLink="true">${xmlEscape(link)}</guid>`,
  ]
  // Publication time, not the start: readers sort by pubDate.
  const published = rssDate(event.createdAt)
  if (published) lines.push(`      <pubDate>${published}</pubDate>`)
  for (const tag of event.tags) {
    lines.push(`      <category>${xmlEscape(tag)}</category>`)
  }
  const description = itemDescription(event, opts)
  if (description) {
    // Escaped again on purpose: the paragraphs are HTML inside an XML element.
    lines.push(`      <description>${xmlEscape(description)}</description>`)
  }
  lines.push('    </item>')
  return lines
}

export const FEED_TITLE = `${BRAND_NAME} — your feed`

export const FEED_DESCRIPTION =
  'Events you saved and venues you follow, soonest first.'

export function buildFeed(events: RssEvent[], opts: RssOptions): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${xmlEscape(FEED_TITLE)}</title>`,
    `    <link>${xmlEscape(`${opts.origin}/`)}</link>`,
    `    <description>${xmlEscape(FEED_DESCRIPTION)}</description>`,
    `    <atom:link href="${xmlEscape(opts.selfUrl)}" rel="self" type="application/rss+xml"/>`,
  ]
  const built = rssDate(opts.nowMs)
  if (built) lines.push(`    <lastBuildDate>${built}</lastBuildDate>`)
  for (const event of events) lines.push(...itemLines(event, opts))
  lines.push('  </channel>', '</rss>', '')
  return lines.join('\n')
}

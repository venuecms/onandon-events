import { BRAND_NAME } from '../brand.ts'
import { formatDateLine, formatTimeRange } from '../display/datetime.ts'
import { eventStatusSlug, venueLine } from '../display/event.ts'
import { DEFAULT_LOCALE } from '../i18n/locales.ts'
import { DAY_MS, hasTimeOfDay, hasZoneDesignator } from '../events/parse.ts'
import { markdownToPlainText } from '../markdown.ts'
import type { CardEvent, VenueEvent } from '../events/types.ts'

// Pure string assembly with no server imports, like lib/calendar/ics.ts: the
// /api/feed.xml route does the PDS and store reads and hands plain events in.

/**
 * The prose is optional on top of a CardEvent: an event evicted from the store
 * between the two reads still makes an item out of the card already in hand.
 */
export type RssEvent = CardEvent &
  Partial<Pick<VenueEvent, 'description' | 'descriptionFacets'>>

export type RssOptions = {
  // Origin for item links, e.g. https://events.onandon.cc
  origin: string
  // This feed's own address, for the atom:link rel="self" a validator wants.
  selfUrl: string
  // Build time, for lastBuildDate. Passed in so this module has no clock.
  nowMs: number
  // The name each publisher claimed on its venue page, by DID. Absent for one
  // that claimed no page, present as null for one that claimed under no name of
  // its own — the distinction venueLine reads.
  claimedNames?: ReadonlyMap<string, string | null>
}

// RFC 822 dates, which is what every reader parses. `toUTCString` is the RFC
// 1123 form of it, with a four-digit year, which RSS 2.0 explicitly allows.
export function rssDate(value: string | number | undefined): string | null {
  if (value === undefined) return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toUTCString()
}

// Text and attribute values escaped the same way: the quote forms are harmless
// in element text, and one escaper means an attribute can never be built with
// the text one by mistake. The control-character strip is not cosmetic: event
// prose comes from arbitrary records, XML 1.0 admits no C0 control except tab,
// newline and carriage return, and one stray 0x0c makes the whole document
// non-XML.
export function xmlEscape(text: string): string {
  return stripControls(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// Character by character rather than as a character class, which eslint refuses
// on readability grounds. Two holes in XML 1.0's Char production: the C0
// controls except tab/newline/return, and U+FFFE/U+FFFF. The two that are line
// breaks become one. A vertical tab is what a soft break pasted out of a word
// processor arrives as, and deleting it would run the line before into the line
// after.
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
 * A reader has nowhere to put a date of its own — pubDate is when the item was
 * published — so this is the only place the date reaches a subscriber, and it has
 * to be unambiguous without knowing where they are. So every date prints as the
 * wall clock the publisher wrote with the offset the record pinned beside it: a
 * show at 20:00 in New York says "20:00 UTC-04:00". A date-only value prints no
 * time, and a timed value with no zone prints the clock and nothing more, since
 * claiming UTC would invent a fact.
 */
export function eventWhenText(event: RssEvent): string | null {
  const start = stampOf(event.startsAt)
  if (!start) return null
  const end = rangeEnd(event, start)
  if (!end) return clockLine(start)
  if (end.day !== start.day) {
    // Across days each half carries its own label: a run can open on a clock
    // and close on a bare date, and the two need not be in the same zone.
    return `${clockLine(start)} – ${clockLine(end)}`
  }
  // On one day the day is said once, so the two times share a single label —
  // which they may only do when the record wrote them in the same zone.
  if (start.time && end.time && end.label === start.label) {
    return `${start.day}, ${start.time}–${end.time}${start.label}`
  }
  return clockLine(start)
}

/**
 * `day` and `time` are the wall clock the record carries; `label` names the zone
 * it pinned, empty when it pinned none; `ms` is the real instant.
 */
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
  // Formatted in UTC off an instant shifted by the record's own offset, which
  // is how the wall clock it was written as comes back out. Intl has no
  // fixed-offset zone to ask for, and the venue's IANA zone is not in the
  // record at all.
  const shifted = new Date(ms + (offset ?? 0) * 60_000)
  // The shift can leave the range Date can represent. One item losing its date
  // line is the cost; a throwing toISOString would cost the subscriber the
  // whole feed.
  if (Number.isNaN(shifted.getTime())) return null
  const local = shifted.toISOString()
  // Pinned to DEFAULT_LOCALE: the feed is a public artifact at a URL with no
  // locale in it, cached by the response cache and again by every reader, so a
  // per-request language would be served to every other subscriber.
  const day = formatDateLine(DEFAULT_LOCALE, local, 'UTC')
  if (!day) return null
  return {
    day,
    // formatTimeRange with no end is the start label alone, in the 24h form the
    // rest of the app prints.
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

// Nothing for a record that pinned no zone, and the offset it did pin
// otherwise, spelled as the record spells it — so a subscriber can tell a 20:00
// in Stockholm from a 20:00 in New York.
function zoneLabel(offset: number | null): string {
  if (offset === null) return ''
  if (offset === 0) return ' UTC'
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const minutes = String(abs % 60).padStart(2, '0')
  return ` UTC${sign}${hours}:${minutes}`
}

// Whether the record's end is worth printing at all; how it is printed beside
// the start is eventWhenText's question. Two refusals: an end that is not after
// the start, which is garbage; and an end within a day of a start where either
// side is written as a bare day, since the iCal convention writes an event "on
// the 10th" as ending on the 11th. Past a day the end is printed as the record
// wrote it.
function rangeEnd(event: RssEvent, start: Stamp): Stamp | null {
  const end = stampOf(event.endsAt)
  if (!end || !(end.ms > start.ms)) return null
  const allDay = !hasTimeOfDay(event.endsAt) || !hasTimeOfDay(event.startsAt)
  if (allDay && end.ms - start.ms <= DAY_MS) return null
  return end
}

// A timed date with no zone designator, read as UTC so the wall clock the
// publisher wrote is the wall clock that prints. Anything else is already
// unambiguous to Date.parse and passes through.
function normalizeZoneless(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (!hasTimeOfDay(value) || hasZoneDesignator(value)) return value
  return `${value}Z`
}

// Markup, because `<description>` is HTML to every mainstream reader — the
// opposite of the calendar export's plain text. The parts below are paragraphs
// and every newline within one is a <br>. The prose itself is still flattened
// markdown rather than rendered markup: markdownToPlainText writes the facets'
// urls out beside their labels, and handing a reader half-trusted HTML out of
// someone else's PDS is not a trade worth making.
function itemDescription(event: RssEvent, opts: RssOptions): string | null {
  const prose = event.description
    ? markdownToPlainText(event.description, event.descriptionFacets)
    : ''
  // Through the same three-source rule the card and the agenda draw. `get`
  // returns undefined for a publisher with no claim and null for one that
  // claimed under no name, which is exactly the distinction venueLine takes.
  const claimed = opts.claimedNames?.get(event.did)
  const parts = [
    // First, because a cancelled show is the one thing a subscriber has to read
    // before the rest of the item. Upper-cased here, since a feed item carries
    // no CSS.
    //
    // The bare slug, not a translated note: this feed is DEFAULT_LOCALE and the
    // English catalog spells each status as its own slug. display.test.ts in
    // apps/web holds those two together, so a copy change that would make them
    // differ fails there rather than quietly anglicising this line into a
    // lexicon token.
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
  // The permalink is the item's identity as well as its link: /events/did/rkey
  // is stable across the collection variants the store may hold one record
  // under, and a reader files an item under its guid, so one that moved would
  // arrive twice.
  const link = `${opts.origin}/events/${event.did}/${event.rkey}`
  const lines = [
    '    <item>',
    `      <title>${xmlEscape(event.name)}</title>`,
    `      <link>${xmlEscape(link)}</link>`,
    `      <guid isPermaLink="true">${xmlEscape(link)}</guid>`,
  ]
  // When the record was published, which is what an item's date means. Not the
  // start: a reader sorting by pubDate would file next year's show above
  // tonight's.
  const published = rssDate(event.createdAt)
  if (published) lines.push(`      <pubDate>${published}</pubDate>`)
  for (const tag of event.tags) {
    lines.push(`      <category>${xmlEscape(tag)}</category>`)
  }
  const description = itemDescription(event, opts)
  if (description) {
    // Escaped a second time on purpose, and not a double-escape bug: the
    // paragraphs are HTML, and HTML inside an XML element is text. One pass
    // happened inside, over the record's own words; this one is over the markup
    // around them.
    lines.push(`      <description>${xmlEscape(description)}</description>`)
  }
  lines.push('    </item>')
  return lines
}

// Per-subscriber feeds all carry the same title because the DID in the URL is
// not a name, and resolving the viewer's handle would be a second network call
// on every unattended poll for a string they already know: it is their own
// feed.
export const FEED_TITLE = `${BRAND_NAME} — your feed`

// This feed is two of the For You page's three legs. The third is left to the
// page: the events friends are going to need the viewer's Bluesky graph walked
// per poll against a third-party appview.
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

import { BRAND_NAME } from '#/lib/brand'
import {
  eventStatusNote,
  formatDateLine,
  formatTimeRange,
  venueLine,
} from '#/lib/display'
import { DAY_MS, hasTimeOfDay, hasZoneDesignator } from '#/lib/events/parse'
import { markdownToPlainText } from '#/lib/markdown'
import type { CardEvent, VenueEvent } from '#/lib/events/types'

// RSS 2.0 export of the For You feed (VEN-1077). Pure string assembly with no
// server imports, like lib/calendar/ics.ts beside it: the /api/feed.xml route
// does the PDS and store reads and hands plain events in, so the format is
// unit-testable and client-safe.

/**
 * What one item needs. A CardEvent is what the feed composes from, and the
 * prose is optional on top of it: the route hydrates the full payload for the
 * items it ends up printing, and an event evicted from the store between the
 * two reads still makes an item out of the card it already has.
 */
export type RssEvent = CardEvent &
  Partial<Pick<VenueEvent, 'description' | 'descriptionFacets'>>

export type RssOptions = {
  // Origin for item links, e.g. https://atoll.events
  origin: string
  // This feed's own address, for the atom:link rel="self" a validator wants.
  selfUrl: string
  // Build time, for lastBuildDate. Passed in so this module has no clock.
  nowMs: number
  // The name each publisher claimed on its venue page, by DID, for the one
  // line of an item that says where this is (see venueLine). A publisher
  // that claimed no page is absent; one that claimed a page under no name of
  // its own is present as null, which is the distinction venueLine reads.
  //
  // Absent altogether where a caller has not asked the presence mirror —
  // then an item names the room its record carries, as a card does without
  // the mirror.
  claimedNames?: ReadonlyMap<string, string | null>
}

// Dates in the feed's own elements are RFC 822, which is what every reader
// parses. `toUTCString` is the RFC 1123 form of it ("Sat, 12 Jul 2026
// 18:00:00 GMT") — a four-digit year, which RSS 2.0 explicitly allows.
export function rssDate(value: string | number | undefined): string | null {
  if (value === undefined) return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toUTCString()
}

// XML text and attribute values, escaped the same way: the quote forms are
// harmless in element text, and one escaper means an attribute can never be
// built with the text one by mistake.
//
// The control-character strip is not cosmetic. Event prose comes from
// arbitrary records on other people's PDSs, and XML 1.0 admits no C0 control
// except tab, newline and carriage return — one stray 0x0c in a description
// and the whole document is not XML any more, so a reader drops the feed
// rather than the item.
export function xmlEscape(text: string): string {
  return stripControls(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// Character by character rather than as a character class: a class of control
// characters is a regex nobody can read, and eslint refuses one on those
// grounds.
//
// Two holes in XML 1.0's Char production, both of which a parser treats as a
// broken document rather than a bad character: the C0 controls except tab,
// newline and carriage return; and U+FFFE/U+FFFF, the two noncharacters that
// a byte-order mark mangled on its way through a CMS leaves behind. The
// noncharacters in the other planes are legal Char, and a lone surrogate
// never reaches a parser — UTF-8 encoding replaces it.
//
// The two that are line breaks become one. A vertical tab is what a soft
// break pasted out of a word processor arrives as, and deleting it would run
// the line before into the line after — "Doors\u000B19:00" is two lines, not
// "Doors19:00".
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
 * When the event is, as a line of prose for the item's description.
 *
 * A reader has nowhere to put a date of its own — pubDate is when the item
 * was published, not when the event happens — so this is the only place the
 * date reaches a subscriber, and it has to be unambiguous without knowing
 * where they are.
 *
 * So every date prints as the wall clock the publisher wrote, with the offset
 * the record pinned named beside it. A show at 20:00 in New York says
 * "20:00 UTC-04:00" and not "00:00 UTC" the following day — which is the same
 * instant, correctly labelled, and the wrong evening to tell someone about.
 * The app's own pages make the opposite trade for the opposite reason: they
 * re-render in the *viewer's* zone after mount, which an unattended poll
 * cannot know.
 *
 * Three shapes, because a record's own date says different amounts:
 *
 *  - date-only: names a calendar day, so it prints as that day and no time.
 *    A "00:00" here would be a time the record never claimed.
 *  - timed with a zone: the clock as written, labelled with that zone.
 *  - timed without a zone: the clock as written and nothing more. Claiming
 *    UTC would be inventing a fact, and Date.parse would otherwise resolve it
 *    against whatever zone the server happens to run in.
 *
 * An end is printed when it adds something: a second time on the start's own
 * day, or a second day for a run that spans them. The feed keeps a multi-day
 * event for as long as it is on (see selectFeedEvents), so an exhibition that
 * opened in June has to say it runs to the end of July — without that it
 * reads as something the subscriber has already missed.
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
  // Anything else is the start alone: "20:00–23:00 UTC+02:00" for an end that
  // was never in that zone states a time the record does not claim.
  if (start.time && end.time && end.label === start.label) {
    return `${start.day}, ${start.time}–${end.time}${start.label}`
  }
  return clockLine(start)
}

/**
 * A record date as the feed prints it.
 *
 * `day` and `time` are the wall clock the record carries; `label` names the
 * zone it pinned, empty when it pinned none. `ms` is the real instant, for
 * the ordering questions rangeEnd asks.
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
  // fixed-offset zone to ask for instead, and the venue's IANA zone is not in
  // the record at all.
  const shifted = new Date(ms + (offset ?? 0) * 60_000)
  // The shift can leave the range Date can represent, for a record at the
  // very edge of it. One item losing its date line is the cost of that; a
  // throwing toISOString would cost the subscriber the whole feed.
  if (Number.isNaN(shifted.getTime())) return null
  const local = shifted.toISOString()
  const day = formatDateLine(local, 'UTC')
  if (!day) return null
  return {
    day,
    // formatTimeRange with no end is the start label alone, in the 24h form
    // the rest of the app prints.
    time: hasTimeOfDay(value) ? formatTimeRange(local, undefined, 'UTC') : null,
    label: zoneLabel(offset),
    ms,
  }
}

// Minutes east of UTC that the record pinned, or null where it pinned none.
function zoneOffsetMinutes(value: string | undefined): number | null {
  if (!hasZoneDesignator(value) || value === undefined) return null
  const offset = /([+-])(\d{2}):?(\d{2})$/.exec(value)
  if (!offset) return 0 // the Zulu marker, either case
  const minutes = Number(offset[2]) * 60 + Number(offset[3])
  return offset[1] === '-' ? -minutes : minutes
}

// What to print after a time: nothing for a record that pinned no zone, and
// the offset it did pin otherwise — spelled as the record spells it, so a
// subscriber can tell a 20:00 in Stockholm from a 20:00 in New York.
function zoneLabel(offset: number | null): string {
  if (offset === null) return ''
  if (offset === 0) return ' UTC'
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const minutes = String(abs % 60).padStart(2, '0')
  return ` UTC${sign}${hours}:${minutes}`
}

// Whether the record's end is worth printing at all. How it is printed beside
// the start is eventWhenText's question.
//
// Two refusals:
//
//  - an end that is not after the start, which is garbage rather than an
//    early finish (the calendar export refuses the same way);
//  - an end within a day of a start where either side is written as a bare
//    day. Such a value names a day rather than a moment, and the iCal
//    convention writes an event "on the 10th" as ending on the 11th — at
//    midnight, with or without a clock on it — so printing it turns every
//    all-day event into a two-day run.
//
// Past a day the end is printed as the record wrote it, which is deliberately
// not the same reading: suppressing a one-day span assumes the exclusive
// convention, and printing a longer one assumes nothing. The asymmetry is the
// honest one. Publishers write both conventions, so a run of "1 June to 1
// July" is a month either way and only its last day is in question — where a
// one-day span is the *whole* of what an all-day event says, and reading it
// as two days is wrong for almost every record that carries one.
function rangeEnd(event: RssEvent, start: Stamp): Stamp | null {
  const end = stampOf(event.endsAt)
  if (!end || !(end.ms > start.ms)) return null
  const allDay = !hasTimeOfDay(event.endsAt) || !hasTimeOfDay(event.startsAt)
  if (allDay && end.ms - start.ms <= DAY_MS) return null
  return end
}

// A timed date with no zone designator, read as UTC so the wall clock the
// publisher wrote is the wall clock that prints (see eventWhenText). Anything
// else — a date-only value, or one that pinned its zone — is already
// unambiguous to Date.parse and passes through.
function normalizeZoneless(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (!hasTimeOfDay(value) || hasZoneDesignator(value)) return value
  return `${value}Z`
}

// The item's body, as the paragraphs a reader renders.
//
// Markup, because `<description>` is HTML to every mainstream reader — the
// opposite of the calendar export's DESCRIPTION, which is plain text with a
// real newline escape. Blank lines would come out as one run-on sentence
// there, so the parts below are paragraphs; every newline *within* one — the
// blank line between two markdown paragraphs included — is a <br>, which is
// what keeps the prose's own shape without reading its markup back.
//
// The prose itself is still flattened markdown rather than rendered markup:
// the source carries its links in facets (VEN-1004), markdownToPlainText is
// what writes those urls out beside their labels, and handing a reader
// half-trusted HTML out of someone else's PDS is not a trade worth making
// for a feed item.
function itemDescription(event: RssEvent, opts: RssOptions): string | null {
  const prose = event.description
    ? markdownToPlainText(event.description, event.descriptionFacets)
    : ''
  // Through the same three-source rule the card and the agenda draw, so a
  // venue that names itself only in its presence record is named here too —
  // the one claim that is nowhere in the event payload. `get` returns
  // undefined for a publisher with no claim and null for one that claimed
  // under no name, which is exactly the distinction venueLine takes.
  const claimed = opts.claimedNames?.get(event.did)
  const parts = [
    // First, because a cancelled show is the one thing a subscriber has to
    // read before the rest of the item — the sibling calendar export says the
    // same thing as STATUS:CANCELLED. Quiet for an ordinary confirmed event.
    // Upper-cased here rather than by a stylesheet, as the event page prints
    // it: a feed item carries no CSS of its own.
    eventStatusNote(event.status)?.toUpperCase() ?? null,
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
  // is the (did, rkey) pair the whole app addresses an event by, so it is
  // stable across the collection variants the store may hold one record under
  // — the ICS export keys its UID off the same pair. A reader files an item
  // under its guid, so one that moved would arrive as a second copy of an
  // event the subscriber has already seen.
  const link = `${opts.origin}/events/${event.did}/${event.rkey}`
  const lines = [
    '    <item>',
    `      <title>${xmlEscape(event.name)}</title>`,
    `      <link>${xmlEscape(link)}</link>`,
    `      <guid isPermaLink="true">${xmlEscape(link)}</guid>`,
  ]
  // When the record was published, which is what an item's date means. Not
  // the start: a reader sorting by pubDate would then file next year's show
  // above tonight's, and show both as having been published in the future.
  const published = rssDate(event.createdAt)
  if (published) lines.push(`      <pubDate>${published}</pubDate>`)
  for (const tag of event.tags) {
    lines.push(`      <category>${xmlEscape(tag)}</category>`)
  }
  const description = itemDescription(event, opts)
  if (description) {
    // Escaped a second time on purpose, and not a double-escape bug: the
    // paragraphs are HTML, and HTML inside an XML element is text. One pass
    // happened inside, over the record's own words; this one is over the
    // markup around them, so a reader un-escapes exactly one layer and is
    // left with the HTML it renders.
    lines.push(`      <description>${xmlEscape(description)}</description>`)
  }
  lines.push('    </item>')
  return lines
}

// What a reader shows in its subscription list — the product, then whose feed
// this is. Per-subscriber feeds all carry the same title because the DID in
// the URL is not a name, and resolving the viewer's handle would be a second
// network call on every unattended poll for a string the subscriber already
// knows: it is their own feed.
export const FEED_TITLE = `${BRAND_NAME} — your feed`

// The channel's own account of its scope, which is load-bearing rather than
// decorative: this feed is two of the For You page's three legs. The events
// friends are going to need the viewer's Bluesky graph walked per poll
// against a third-party appview, and a reader polls unattended per
// subscriber, so that leg is left to the page.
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

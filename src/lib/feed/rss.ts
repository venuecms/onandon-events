import { BRAND_NAME } from '#/lib/brand'
import { formatDateLine, formatTimeRange, venueLine } from '#/lib/display'
import { hasTimeOfDay, hasZoneDesignator } from '#/lib/events/parse'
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
// grounds. Tab, newline and carriage return are the three C0 controls XML 1.0
// admits; everything below them goes.
function stripControls(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 0x20 && ch !== '\t' && ch !== '\n' && ch !== '\r') continue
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
 * Three shapes, because a record's own date says different amounts:
 *
 *  - date-only: names a calendar day, so it prints as that day and no time.
 *    A "00:00" here would be a time the record never claimed.
 *  - timed with a zone: a real instant, printed in UTC and labelled as such.
 *    Converting to a guess at the venue's zone is what the app's pages do
 *    with the *viewer's* zone after mount, which no feed poll can know.
 *  - timed without a zone: the publisher wrote a wall clock and meant the
 *    venue's own. Read as UTC so that clock survives the round trip, and
 *    printed with no zone label — claiming UTC would be inventing a fact,
 *    and Date.parse would otherwise resolve it against whatever zone the
 *    server happens to run in.
 */
export function eventWhenText(event: RssEvent): string | null {
  const starts = normalizeZoneless(event.startsAt)
  const date = formatDateLine(starts, 'UTC')
  if (!date) return null
  if (!hasTimeOfDay(event.startsAt)) return date
  const time = formatTimeRange(starts, rangeEnd(event), 'UTC')
  if (!time) return date
  const zone = hasZoneDesignator(event.startsAt) ? ' UTC' : ''
  return `${date}, ${time}${zone}`
}

// The end of the printed range, or nothing when the record's end cannot be
// put beside its start.
//
// Two refusals. A date-only end names a day, and printing it would make an
// evening show read as finishing at midnight — before it started. And an end
// that disagrees with the start about zones cannot share the start's label:
// a zoned start with a zoneless end prints "18:00–23:00 UTC" for a show whose
// end was never in UTC, which is a time the record does not claim. The start
// alone is the honest half in both cases.
function rangeEnd(event: RssEvent): string | undefined {
  if (!hasTimeOfDay(event.endsAt)) return undefined
  if (hasZoneDesignator(event.endsAt) !== hasZoneDesignator(event.startsAt)) {
    return undefined
  }
  return normalizeZoneless(event.endsAt)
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

// The item's body: where and when, then the event's own prose. Plain text
// rather than HTML, for the reason the calendar export flattens markdown —
// the source is markdown with its links in facets (VEN-1004), and a reader
// that renders a description as HTML would show the syntax while one that
// does not would show the tags.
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
    eventWhenText(event),
    venueLine(event, claimed).label,
    prose ? prose : null,
  ].filter((part): part is string => part !== null && part.length > 0)
  return parts.length > 0 ? parts.join('\n\n') : null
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

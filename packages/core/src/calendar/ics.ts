import { BRAND_NAME } from '../brand.ts'
import { refKey, refKeysOf, startInstantMs } from '../events/parse.ts'
import { markdownToPlainText } from '../markdown.ts'
import type { VenueEvent } from '../events/types.ts'

// iCalendar (RFC 5545) export of saved events. Pure string assembly with no
// server imports so it stays unit-testable and client-safe; the /api route
// does the PDS/store reads and hands plain events in.

export type CalendarOptions = {
  // Origin for per-event URL properties, e.g. https://atoll.events
  origin: string
}

const CRLF = '\r\n'
const MAX_LINE_OCTETS = 75

export function icsEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
}

// ICS UTC timestamp (YYYYMMDDTHHMMSSZ) from any Date.parse-able string;
// null when the value doesn't parse, so callers can skip the property.
export function icsUtc(value: string | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

// RFC 5545 §3.1 line folding: content lines are capped at 75 octets;
// continuation lines begin with a single space that counts toward the cap.
// Folds on character boundaries so multibyte text is never split mid-rune.
const encoder = new TextEncoder()

function foldLine(line: string): string[] {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) return [line]
  const out: string[] = []
  let current = ''
  let octets = 0
  for (const ch of line) {
    const width = encoder.encode(ch).length
    if (octets + width > MAX_LINE_OCTETS) {
      out.push(current)
      current = ' '
      octets = 1
    }
    current += ch
    octets += width
  }
  out.push(current)
  return out
}

// The lexicon encodes status as `<nsid>#scheduled` etc. (see
// eventStatusNote); ICS only distinguishes confirmed/tentative/cancelled.
function icsStatus(status: string | undefined): string {
  const note = status?.split('#').pop()
  if (note === 'cancelled') return 'CANCELLED'
  if (note === 'postponed' || note === 'planned') return 'TENTATIVE'
  return 'CONFIRMED'
}

// The first entry that names a place, not the first entry: `locations[]` is a
// union whose coordinate and identifier members carry nothing to print, and
// either of those routinely leads the array.
function locationText(event: VenueEvent): string | null {
  for (const loc of event.locations) {
    // Trimmed before the emptiness test, as addressRows is: a whitespace-only
    // field would otherwise end the scan on a line that prints as nothing.
    const parts = [loc.name, loc.street, loc.locality, loc.country]
      .map((p) => p?.trim() ?? '')
      .filter((p) => p.length > 0)
    if (parts.length > 0) return parts.join(', ')
  }
  return null
}

function eventLines(event: VenueEvent, opts: CalendarOptions): string[] {
  const start = icsUtc(event.startsAt)
  // DTSTART is mandatory on a VEVENT; an undated event has no place on a
  // calendar grid, so it is omitted rather than pinned to a fake time.
  if (!start) return []
  const lines = [
    'BEGIN:VEVENT',
    // The host here is the product's domain, not its name, and it survived
    // the rename to Venue Events on purpose (VEN-1015). A UID is the key a
    // calendar program files an event under: change it and the next export
    // of a show the viewer already has lands beside the old copy instead of
    // replacing it.
    `UID:${event.did}.${event.rkey}@atoll.events`,
    `DTSTAMP:${icsUtc(event.createdAt) ?? start}`,
    `DTSTART:${start}`,
  ]
  const end = icsUtc(event.endsAt)
  if (end && end > start) lines.push(`DTEND:${end}`)
  lines.push(`SUMMARY:${icsEscape(event.name)}`)
  if (event.description) {
    // A calendar client shows DESCRIPTION verbatim and has nowhere to render
    // markup, so a markdown description comes through as the prose it stands
    // for rather than as its syntax (VEN-997).
    // Facets too: a label whose url lives only in a facet would otherwise
    // reach the calendar as a word with nothing behind it (VEN-1004).
    const plain = markdownToPlainText(
      event.description,
      event.descriptionFacets,
    )
    if (plain) lines.push(`DESCRIPTION:${icsEscape(plain)}`)
  }
  const location = locationText(event)
  if (location) lines.push(`LOCATION:${icsEscape(location)}`)
  lines.push(`URL:${opts.origin}/events/${event.did}/${event.rkey}`)
  if (event.tags.length > 0) {
    lines.push(`CATEGORIES:${event.tags.map(icsEscape).join(',')}`)
  }
  lines.push(`STATUS:${icsStatus(event.status)}`, 'END:VEVENT')
  return lines
}

export function buildCalendar(
  events: VenueEvent[],
  opts: CalendarOptions,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    // Both are iCalendar TEXT, so both go through the escaper like every
    // other TEXT property here. A no-op for today's name — but the name is
    // now one shared constant, and a later one holding a comma or a
    // semicolon would otherwise split the property in two.
    `PRODID:-//${icsEscape(BRAND_NAME)}//saved events//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(BRAND_NAME)} — saved`,
  ]
  for (const event of events) lines.push(...eventLines(event, opts))
  lines.push('END:VCALENDAR')
  return lines.flatMap(foldLine).join(CRLF) + CRLF
}

// Through the shared identity helpers, the same rule composeFeed and the
// activity cards use: bookmarks match by (did, rkey), not exact uri, so one
// written under another collection variant of the record still counts.
/**
 * How long a calendar poll's answer may be kept.
 *
 * s-maxage so the CDN answers repeat polls too: max-age alone only spares a
 * client that keeps its own copy. `requested` is how many bookmarked events
 * the store was asked about and `found` how many it answered with — bookmarks
 * that resolved to nothing may mean a store that has not warmed up, and
 * pinning that empty calendar would drop every event from a subscriber's app
 * for the whole window.
 */
export function calendarCacheControl(requested: number, found: number): string {
  return requested > 0 && found === 0
    ? 'no-store'
    : 'public, max-age=300, s-maxage=300'
}

export function selectSavedEvents(
  events: VenueEvent[],
  savedUris: Iterable<string>,
): VenueEvent[] {
  const saved = refKeysOf(savedUris)
  return events
    .filter((event) => saved.has(refKey(event.did, event.rkey)))
    .sort((a, b) => startInstantMs(a.startsAt) - startInstantMs(b.startsAt))
}

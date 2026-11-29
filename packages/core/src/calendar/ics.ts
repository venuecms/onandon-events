import { BRAND_NAME } from '../brand.ts'
import { refKey, refKeysOf, startInstantMs } from '../events/parse.ts'
import { markdownToPlainText } from '../markdown.ts'
import type { VenueEvent } from '../events/types.ts'

// Pure string assembly with no server imports, so it stays client-safe.

export type CalendarOptions = {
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

export function icsUtc(value: string | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

// RFC 5545 §3.1: 75-octet lines, folded on character boundaries so multibyte
// text is never split.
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

function icsStatus(status: string | undefined): string {
  const note = status?.split('#').pop()
  if (note === 'cancelled') return 'CANCELLED'
  if (note === 'postponed' || note === 'planned') return 'TENTATIVE'
  return 'CONFIRMED'
}

// The first entry that names a place: coordinate and identifier members often lead.
function locationText(event: VenueEvent): string | null {
  for (const loc of event.locations) {
    const parts = [loc.name, loc.street, loc.locality, loc.country]
      .map((p) => p?.trim() ?? '')
      .filter((p) => p.length > 0)
    if (parts.length > 0) return parts.join(', ')
  }
  return null
}

function eventLines(event: VenueEvent, opts: CalendarOptions): string[] {
  const start = icsUtc(event.startsAt)
  // DTSTART is mandatory; an undated event is omitted rather than given a fake time.
  if (!start) return []
  const lines = [
    'BEGIN:VEVENT',
    // Deliberately not `origin`: re-keying a UID duplicates events already in a
    // viewer's calendar.
    `UID:${event.did}.${event.rkey}@atoll.events`,
    `DTSTAMP:${icsUtc(event.createdAt) ?? start}`,
    `DTSTART:${start}`,
  ]
  const end = icsUtc(event.endsAt)
  if (end && end > start) lines.push(`DTEND:${end}`)
  lines.push(`SUMMARY:${icsEscape(event.name)}`)
  if (event.description) {
    // Plain text with facet urls written out: calendar clients render no markup.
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
    `PRODID:-//${icsEscape(BRAND_NAME)}//saved events//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(BRAND_NAME)} — saved`,
  ]
  for (const event of events) lines.push(...eventLines(event, opts))
  lines.push('END:VCALENDAR')
  return lines.flatMap(foldLine).join(CRLF) + CRLF
}

/**
 * An all-empty answer for bookmarks may be a cold store, and pinning it would
 * drop every event from a subscriber's app for the whole window.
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

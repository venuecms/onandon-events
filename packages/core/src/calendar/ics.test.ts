import { describe, expect, it } from 'vitest'
import {
  buildCalendar,
  calendarCacheControl,
  icsEscape,
  icsUtc,
  selectSavedEvents,
} from './ics.ts'
import { BRAND_NAME } from '../brand.ts'
import type { VenueEvent } from '../events/types.ts'

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: 'at://did:plc:abc/community.lexicon.calendar.event/rkey1',
    did: 'did:plc:abc',
    rkey: 'rkey1',
    name: 'Test Event',
    createdAt: '2026-07-01T10:00:00.000Z',
    startsAt: '2026-07-12T20:00:00+02:00',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

const OPTS = { origin: 'https://events.onandon.cc' }

describe('icsUtc', () => {
  it('converts an ISO datetime with offset to a UTC ics stamp', () => {
    expect(icsUtc('2026-07-12T20:00:00+02:00')).toBe('20260712T180000Z')
  })

  it('passes through a Z datetime', () => {
    expect(icsUtc('2026-01-05T03:04:05.678Z')).toBe('20260105T030405Z')
  })

  it('returns null for garbage and missing values', () => {
    expect(icsUtc('not a date')).toBeNull()
    expect(icsUtc(undefined)).toBeNull()
    expect(icsUtc('')).toBeNull()
  })
})

describe('icsEscape', () => {
  it('escapes backslash, semicolon, comma, and newlines', () => {
    expect(icsEscape('a,b;c\nd\\e')).toBe('a\\,b\\;c\\nd\\\\e')
  })

  it('drops carriage returns', () => {
    expect(icsEscape('a\r\nb')).toBe('a\\nb')
  })
})

describe('selectSavedEvents', () => {
  const eventA = makeEvent()
  const eventB = makeEvent({
    uri: 'at://did:plc:xyz/community.lexicon.calendar.event/rkey2',
    did: 'did:plc:xyz',
    rkey: 'rkey2',
    name: 'Earlier Event',
    startsAt: '2026-07-10T20:00:00Z',
  })
  const undated = makeEvent({
    uri: 'at://did:plc:und/community.lexicon.calendar.event/rkey3',
    did: 'did:plc:und',
    rkey: 'rkey3',
    name: 'Undated',
    startsAt: undefined,
  })

  it('matches bookmarks by (did, rkey) across collection variants', () => {
    const saved = selectSavedEvents(
      [eventA],
      ['at://did:plc:abc/events.smokesignal.calendar.event/rkey1'],
    )
    expect(saved).toHaveLength(1)
    expect(saved[0].uri).toBe(eventA.uri)
  })

  it('ignores non-at:// bookmark subjects', () => {
    expect(
      selectSavedEvents([eventA], ['https://example.com/page', 'junk']),
    ).toHaveLength(0)
  })

  it('sorts ascending by start with undated events last', () => {
    const saved = selectSavedEvents(
      [undated, eventA, eventB],
      [undated.uri, eventA.uri, eventB.uri],
    )
    expect(saved.map((e) => e.name)).toEqual([
      'Earlier Event',
      'Test Event',
      'Undated',
    ])
  })
})

describe('buildCalendar', () => {
  it('wraps events in a VCALENDAR with CRLF line endings', () => {
    const ics = buildCalendar([makeEvent()], OPTS)
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('VERSION:2.0\r\n')
    expect(ics).toContain('METHOD:PUBLISH\r\n')
    // No bare LF anywhere: every \n is part of a \r\n pair.
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('emits the core VEVENT fields', () => {
    const ics = buildCalendar(
      [
        makeEvent({
          description: 'Doors at 19:00',
          endsAt: '2026-07-12T23:00:00+02:00',
          locations: [
            {
              name: 'Fylkingen',
              street: 'Torkel Knutssonsgatan 2',
              locality: 'Stockholm',
              country: 'SE',
            },
          ],
          tags: ['experimental', 'live'],
        }),
      ],
      OPTS,
    )
    expect(ics).toContain('UID:did:plc:abc.rkey1@atoll.events\r\n')
    expect(ics).toContain('DTSTART:20260712T180000Z\r\n')
    expect(ics).toContain('DTEND:20260712T210000Z\r\n')
    expect(ics).toContain('SUMMARY:Test Event\r\n')
    expect(ics).toContain('DESCRIPTION:Doors at 19:00\r\n')
    expect(ics).toContain(
      'LOCATION:Fylkingen\\, Torkel Knutssonsgatan 2\\, Stockholm\\, SE\r\n',
    )
    expect(ics).toContain(
      'URL:https://events.onandon.cc/events/did:plc:abc/rkey1\r\n',
    )
    expect(ics).toContain('CATEGORIES:experimental,live\r\n')
    expect(ics).toContain('STATUS:CONFIRMED\r\n')
  })

  it('takes LOCATION from the first entry that names a place', () => {
    const ics = buildCalendar(
      [
        makeEvent({
          locations: [
            { fsqPlaceId: '4b0588b6f964a52096f022e3' },
            { latitude: '59.315', longitude: '18.032' },
            { street: 'Torkel Knutssonsgatan 2', locality: 'Stockholm' },
          ],
        }),
      ],
      OPTS,
    )
    expect(ics).toContain('LOCATION:Torkel Knutssonsgatan 2\\, Stockholm\r\n')
  })

  it('does not let a blank field end the scan', () => {
    const ics = buildCalendar(
      [
        makeEvent({
          locations: [
            { name: '  ' },
            { street: 'Torkel Knutssonsgatan 2', locality: 'Stockholm' },
          ],
        }),
      ],
      OPTS,
    )
    expect(ics).toContain('LOCATION:Torkel Knutssonsgatan 2\\, Stockholm\r\n')
  })

  it('omits LOCATION when no entry names a place', () => {
    const ics = buildCalendar(
      [makeEvent({ locations: [{ h3: '8a194ad3056ffff' }] })],
      OPTS,
    )
    expect(ics).not.toContain('LOCATION:')
  })

  it('marks lexicon-cancelled events as CANCELLED', () => {
    const ics = buildCalendar(
      [
        makeEvent({
          status: 'community.lexicon.calendar.event#cancelled',
        }),
      ],
      OPTS,
    )
    expect(ics).toContain('STATUS:CANCELLED\r\n')
  })

  it('marks postponed events as TENTATIVE', () => {
    const ics = buildCalendar(
      [makeEvent({ status: 'community.lexicon.calendar.event#postponed' })],
      OPTS,
    )
    expect(ics).toContain('STATUS:TENTATIVE\r\n')
  })

  it('skips events without a parseable start', () => {
    const ics = buildCalendar(
      [makeEvent({ startsAt: undefined }), makeEvent({ startsAt: 'junk' })],
      OPTS,
    )
    expect(ics).not.toContain('BEGIN:VEVENT')
  })

  it('omits DTEND when the end is missing or not after the start', () => {
    const ics = buildCalendar(
      [makeEvent({ endsAt: '2026-07-12T18:00:00+02:00' })],
      OPTS,
    )
    expect(ics).not.toContain('DTEND')
  })

  it('escapes commas and newlines in text fields', () => {
    const ics = buildCalendar(
      [makeEvent({ name: 'A, B; C', description: 'line1\nline2' })],
      OPTS,
    )
    expect(ics).toContain('SUMMARY:A\\, B\\; C\r\n')
    expect(ics).toContain('DESCRIPTION:line1\\nline2\r\n')
  })

  it('flattens a markdown description — a calendar shows it verbatim', () => {
    const ics = buildCalendar(
      [
        makeEvent({
          description:
            '## Program\n\n**19:00** doors\n\n[tickets](https://t.co/x)',
        }),
      ],
      OPTS,
    )
    expect(ics).toContain(
      'DESCRIPTION:Program\\n\\n19:00 doors\\n\\ntickets (https://t.co/x)',
    )
  })

  it('carries a facet url into the description a calendar shows', () => {
    // The label alone is useless in a calendar entry: there is nothing there
    // to click, so the url has to be written out next to it (VEN-1004).
    const ics = buildCalendar(
      [
        makeEvent({
          description: 'Biljetter via Tickster',
          descriptionFacets: [
            { byteStart: 14, byteEnd: 22, uri: 'https://t.co/x' },
          ],
        }),
      ],
      OPTS,
    )
    expect(ics).toContain('DESCRIPTION:Biljetter via Tickster (https://t.co/x)')
  })

  it('omits DESCRIPTION when a description flattens to nothing', () => {
    // A description of only a divider has no prose to carry.
    const ics = buildCalendar([makeEvent({ description: '---' })], OPTS)
    expect(ics).not.toContain('DESCRIPTION')
  })

  it('folds lines longer than 75 octets onto continuation lines', () => {
    const ics = buildCalendar([makeEvent({ name: 'x'.repeat(200) })], OPTS)
    const encoder = new TextEncoder()
    for (const line of ics.split('\r\n')) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    }
    // Unfolding (CRLF + space removal) restores the full summary.
    expect(ics.replace(/\r\n /g, '')).toContain(`SUMMARY:${'x'.repeat(200)}`)
  })

  it('folds multibyte text on character boundaries', () => {
    const ics = buildCalendar([makeEvent({ name: 'ö'.repeat(120) })], OPTS)
    const encoder = new TextEncoder()
    for (const line of ics.split('\r\n')) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    }
    expect(ics.replace(/\r\n /g, '')).toContain(`SUMMARY:${'ö'.repeat(120)}`)
  })

  it('names the calendar for the saved view', () => {
    const ics = buildCalendar([], OPTS)
    // Escaped, like every other TEXT property: a no-op for today's name,
    // but it states which side of the escaper the shared constant sits on.
    expect(ics).toContain(`X-WR-CALNAME:${icsEscape(BRAND_NAME)} — saved\r\n`)
    expect(ics).toContain(
      `PRODID:-//${icsEscape(BRAND_NAME)}//saved events//EN\r\n`,
    )
  })

  it('scopes the UID to a fixed host, not to the serving origin', () => {
    // A UID is the key the viewer's calendar program files the event under, so
    // re-keying it turns the next export of a show they already saved into a
    // duplicate rather than an update. Every UID line, so a host derived from
    // `OPTS.origin` fails here in whatever shape it arrives.
    const ics = buildCalendar([makeEvent({})], OPTS)
    const uids = ics.split('\r\n').filter((line) => line.startsWith('UID:'))
    expect(uids).toEqual(['UID:did:plc:abc.rkey1@atoll.events'])
  })
})

describe('calendarCacheControl', () => {
  it('lets the CDN answer repeat polls', () => {
    expect(calendarCacheControl(3, 3)).toBe('public, max-age=300, s-maxage=300')
  })

  // Pinning a calendar built from a store that had not warmed up would drop
  // every event from a subscriber's app for the whole window.
  it('refuses to pin a calendar whose bookmarks all resolved to nothing', () => {
    expect(calendarCacheControl(3, 0)).toBe('no-store')
  })

  it('pins an empty calendar for an account that saved nothing', () => {
    expect(calendarCacheControl(0, 0)).toBe('public, max-age=300, s-maxage=300')
  })
})

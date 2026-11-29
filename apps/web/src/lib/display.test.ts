import { describe, expect, it } from 'vitest'
import { translate } from '#/lib/i18n/translate'
import { eventStatusSlug } from '@onandon/events-core/display/event'
import {
  AGENDA_UNDATED_KEY,
  agendaDays,
  agendaFromSections,
  clipVerdict,
  clipVerdictIsFinal,
  coverCanCap,
  coverSizeOnLoad,
  coverWithLoadedSize,
  dayKey,
  descriptionClip,
  eventCoverCandidates,
  eventImageUrl,
  eventStatusNote,
  formatAgendaDay,
  formatClock,
  formatDateLine,
  formatDateTitle,
  formatEndTime,
  formatTimeAgo,
  formatTimeRange,
  upcomingEvents,
  groupByWhen,
  whenSections,
  locationLabel,
  recoverClippedScroll,
  tagChipClass,
  venueAccentClass,
  venueLine,
} from './display'
import type { VenueEvent } from '#/lib/events/types'

function event(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: 'at://did:plc:x/community.lexicon.calendar.event/1',
    did: 'did:plc:x',
    rkey: '1',
    name: 'Event',
    createdAt: '2026-01-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

describe('formatDateLine', () => {
  it('returns null for missing or invalid input', () => {
    expect(formatDateLine('en', undefined, 'UTC')).toBeNull()
    expect(formatDateLine('en', 'not-a-date', 'UTC')).toBeNull()
  })

  it('formats as an uppercase editorial date line', () => {
    expect(formatDateLine('en', '2026-07-04T20:00:00.000Z', 'UTC')).toBe(
      'SATURDAY 4 JULY 2026',
    )
  })

  it('respects the time zone', () => {
    // 23:30Z on the 4th is already the 5th in Stockholm.
    expect(
      formatDateLine('en', '2026-07-04T23:30:00.000Z', 'Europe/Stockholm'),
    ).toBe('SUNDAY 5 JULY 2026')
  })
})

describe('formatTimeRange', () => {
  it('returns null without a start', () => {
    expect(
      formatTimeRange('en', undefined, '2026-07-04T23:00:00.000Z', 'UTC'),
    ).toBe(null)
  })

  it('formats a same-day range with an en dash', () => {
    expect(
      formatTimeRange(
        'en',
        '2026-07-04T20:00:00.000Z',
        '2026-07-04T23:00:00.000Z',
        'UTC',
      ),
    ).toBe('20:00–23:00')
  })

  it('formats a lone start time', () => {
    expect(
      formatTimeRange('en', '2026-07-04T20:00:00.000Z', undefined, 'UTC'),
    ).toBe('20:00')
  })

  it('ignores an invalid end', () => {
    expect(
      formatTimeRange('en', '2026-07-04T20:00:00.000Z', 'not-a-date', 'UTC'),
    ).toBe('20:00')
  })

  it('spells out the end date of a multi-day event', () => {
    expect(
      formatTimeRange(
        'en',
        '2026-07-03T20:00:00.000Z',
        '2026-07-05T02:00:00.000Z',
        'UTC',
      ),
    ).toBe('20:00 – 5 JULY 02:00')
  })
})

describe('dayKey', () => {
  it('produces lexicographically comparable ISO-style keys', () => {
    expect(dayKey(new Date('2026-07-04T20:00:00.000Z'), 'UTC')).toBe(
      '2026-07-04',
    )
    expect(
      dayKey(new Date('2026-12-31T23:30:00.000Z'), 'Europe/Stockholm'),
    ).toBe('2027-01-01')
  })
})

describe('groupByWhen', () => {
  const now = new Date('2026-07-04T12:00:00.000Z')

  it('buckets events into today, this week, later, and past', () => {
    const today = event({ startsAt: '2026-07-04T20:00:00.000Z' })
    const tomorrow = event({ startsAt: '2026-07-05T20:00:00.000Z' })
    const nextWeek = event({ startsAt: '2026-07-11T20:00:00.000Z' })
    const later = event({ startsAt: '2026-07-12T20:00:00.000Z' })
    const past = event({ startsAt: '2026-07-03T20:00:00.000Z' })
    const undated = event({})
    const groups = groupByWhen(
      [today, tomorrow, nextWeek, later, past, undated],
      now,
      'UTC',
    )
    expect(groups.today).toEqual([today])
    expect(groups.thisWeek).toEqual([tomorrow, nextWeek])
    expect(groups.later).toEqual([later, undated])
    expect(groups.past).toEqual([past])
  })

  it('buckets by calendar day in the given zone', () => {
    // 23:30Z today is tomorrow in Stockholm.
    const lateTonight = event({ startsAt: '2026-07-04T23:30:00.000Z' })
    expect(groupByWhen([lateTonight], now, 'UTC').today).toEqual([lateTonight])
    expect(
      groupByWhen([lateTonight], now, 'Europe/Stockholm').thisWeek,
    ).toEqual([lateTonight])
  })
})

describe('eventStatusNote', () => {
  it('stays quiet for missing or default statuses', () => {
    expect(eventStatusNote('en', undefined)).toBeNull()
    expect(
      eventStatusNote('en', 'community.lexicon.calendar.event#scheduled'),
    ).toBeNull()
  })

  it('surfaces noteworthy statuses including planned', () => {
    expect(
      eventStatusNote('en', 'community.lexicon.calendar.event#cancelled'),
    ).toBe('cancelled')
    expect(
      eventStatusNote('en', 'community.lexicon.calendar.event#planned'),
    ).toBe('planned')
  })

  it('is the bare slug in English, which is what the RSS feed prints', () => {
    for (const status of [
      'cancelled',
      'postponed',
      'planned',
      'rescheduled',
      'soldout',
    ]) {
      const token = `community.lexicon.calendar.event#${status}`
      expect(eventStatusNote('en', token)).toBe(eventStatusSlug(token))
    }
  })
})

describe('tagChipClass', () => {
  it('gives every tag the same white chip', () => {
    for (const tag of ['Concert', 'Free Jazz', 'Techno']) {
      expect(tagChipClass(tag)).toBe(
        'bg-surface text-foreground inset-ring inset-ring-border',
      )
    }
  })
})

describe('venueAccentClass', () => {
  it('is deterministic for the same venue', () => {
    expect(venueAccentClass('Fylkingen')).toBe(venueAccentClass('Fylkingen'))
  })
})

describe('locationLabel', () => {
  it('returns null when nothing is usable', () => {
    expect(locationLabel([])).toBeNull()
    expect(locationLabel([{ latitude: '52.5', longitude: '13.4' }])).toBeNull()
  })

  it('joins name and locality', () => {
    expect(locationLabel([{ name: 'Fylkingen', locality: 'Stockholm' }])).toBe(
      'Fylkingen, Stockholm',
    )
  })
})

describe('eventImageUrl', () => {
  it('builds a bsky CDN blob URL from the event did and cover cid', () => {
    expect(
      eventImageUrl(
        event({ did: 'did:plc:abc', image: { cid: 'bafkreicover' } }),
      ),
    ).toBe(
      'https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:abc/bafkreicover@jpeg',
    )
  })

  it('supports the thumbnail variant', () => {
    expect(
      eventImageUrl(
        event({ did: 'did:plc:abc', image: { cid: 'bafkreicover' } }),
        'feed_thumbnail',
      ),
    ).toBe(
      'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:abc/bafkreicover@jpeg',
    )
  })

  it('returns null without a cover image', () => {
    expect(eventImageUrl(event({}))).toBeNull()
  })

  it('rejects cids with path characters', () => {
    expect(
      eventImageUrl(event({ image: { cid: '../../etc/passwd' } })),
    ).toBeNull()
  })

  it('rejects dids with percent-encoded characters', () => {
    expect(
      eventImageUrl(
        event({ did: 'did:web:host%2f..%2fx', image: { cid: 'bafy' } }),
      ),
    ).toBeNull()
  })
})

describe('eventCoverCandidates', () => {
  it('prefers the media[] cover with its own metadata, then artist images', () => {
    const covers = eventCoverCandidates(
      event({
        did: 'did:plc:abc',
        image: { cid: 'bafkreicover', alt: 'Poster', width: 16, height: 9 },
        artists: [{ name: 'A', order: 0, image: 'https://img.example/a.jpg' }],
      }),
      'feed_thumbnail',
    )
    expect(covers).toEqual([
      {
        url: 'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:abc/bafkreicover@jpeg',
        alt: 'Poster',
        width: 16,
        height: 9,
      },
      { url: 'https://img.example/a.jpg', alt: '' },
    ])
  })

  it('never attaches cover metadata to an artist fallback', () => {
    const covers = eventCoverCandidates(
      event({
        image: { cid: 'not/a/cid', alt: 'Poster', width: 16, height: 9 },
        artists: [{ name: 'A', order: 0, image: 'https://img.example/a.jpg' }],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([{ url: 'https://img.example/a.jpg', alt: '' }])
  })

  it('skips artist images with unsafe urls', () => {
    const covers = eventCoverCandidates(
      event({
        artists: [
          { name: 'A', order: 0, image: 'javascript:alert(1)' },
          { name: 'B', order: 1 },
        ],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([])
  })

  it('routes venuecms media urls through this origin', () => {
    const covers = eventCoverCandidates(
      event({
        artists: [
          {
            name: 'Oasen',
            order: 0,
            image:
              'https://app.venuecms.com/api/v2/media/cdn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8',
          },
        ],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([
      {
        url: '/api/v2/media/cdn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8',
        alt: '',
      },
    ])
  })

  it('leaves artist images hosted anywhere else absolute', () => {
    const covers = eventCoverCandidates(
      event({
        artists: [{ name: 'A', order: 0, image: 'https://img.example/a.jpg' }],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([{ url: 'https://img.example/a.jpg', alt: '' }])
  })

  it('resolves venuecms site-relative artist images against the media host', () => {
    const covers = eventCoverCandidates(
      event({
        artists: [
          {
            name: 'Oasen',
            order: 0,
            image: 'sites/cmja1b17100021490wrux6khb/media/eb6fac30-Oasen.png',
          },
        ],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([
      {
        url: 'https://www.venuecms.com/media/sites/cmja1b17100021490wrux6khb/media/eb6fac30-Oasen.png',
        alt: '',
      },
    ])
  })

  it('drops relative artist images that are not venuecms media paths', () => {
    const covers = eventCoverCandidates(
      event({
        artists: [
          { name: 'A', order: 0, image: 'sites/x/media/../../../etc/passwd' },
          { name: 'B', order: 1, image: 'sites/x/media/a%2F..%2Fb.png' },
          { name: 'C', order: 2, image: 'uploads/poster.png' },
          { name: 'D', order: 3, image: 'sites/x/media/' },
        ],
      }),
      'feed_fullsize',
    )
    expect(covers).toEqual([])
  })
})

describe('whenSections', () => {
  const now = new Date('2026-10-03T12:00:00Z')

  it('renders the canonical section list and drops empty buckets', () => {
    const sections = whenSections(
      [
        event({ rkey: 'today', startsAt: '2026-10-03T20:00:00Z' }),
        event({ rkey: 'past', startsAt: '2026-10-01T20:00:00Z' }),
        event({ rkey: 'undated' }),
      ],
      now,
      'UTC',
    )
    expect(sections.map((s) => s.titleKey)).toEqual([
      'when.today',
      'when.upcoming',
      'when.earlier',
    ])
    expect(sections[0].items.map((e) => e.rkey)).toEqual(['today'])
    expect(sections[1].items.map((e) => e.rkey)).toEqual(['undated'])
  })

  it('runs Earlier most recent first, whatever order it was handed', () => {
    const sections = whenSections(
      [
        event({ rkey: 'oldest', startsAt: '2026-09-01T20:00:00Z' }),
        event({ rkey: 'newest', startsAt: '2026-10-02T20:00:00Z' }),
        event({ rkey: 'middle', startsAt: '2026-09-15T20:00:00Z' }),
        event({ rkey: 'soon', startsAt: '2026-10-04T20:00:00Z' }),
        event({ rkey: 'sooner', startsAt: '2026-10-03T20:00:00Z' }),
      ],
      now,
      'UTC',
    )
    expect(sections.at(-1)?.items.map((e) => e.rkey)).toEqual([
      'newest',
      'middle',
      'oldest',
    ])
  })

  it('leads with what is coming, whatever order it was handed', () => {
    const sections = whenSections(
      [
        event({ rkey: 'long-past', startsAt: '2026-01-01T20:00:00Z' }),
        event({ rkey: 'past', startsAt: '2026-10-01T20:00:00Z' }),
        event({ rkey: 'today', startsAt: '2026-10-03T20:00:00Z' }),
        event({ rkey: 'week', startsAt: '2026-10-06T20:00:00Z' }),
        event({ rkey: 'later', startsAt: '2026-11-20T20:00:00Z' }),
      ],
      now,
      'UTC',
    )
    expect(sections.flatMap((s) => s.items.map((e) => e.rkey))).toEqual([
      'today',
      'week',
      'later',
      'past',
      'long-past',
    ])
  })

  it('returns no sections for no events', () => {
    expect(whenSections([], now, 'UTC')).toEqual([])
  })
})

describe('agendaFromSections', () => {
  const now = new Date('2026-10-03T12:00:00Z')

  it('keeps the sections’ own order, so the list opens on the soonest day', () => {
    const sections = whenSections(
      [
        event({ rkey: 'later', startsAt: '2026-11-20T20:00:00Z' }),
        event({ rkey: 'today', startsAt: '2026-10-03T20:00:00Z' }),
        event({ rkey: 'thisWeek', startsAt: '2026-10-05T20:00:00Z' }),
      ],
      now,
      'UTC',
    )
    const days = agendaFromSections('en', sections, 'UTC', now)
    expect(days.flatMap((d) => d.items.map((e) => e.rkey))).toEqual([
      'today',
      'thisWeek',
      'later',
    ])
  })

  it('folds a day split across two sections into one gutter', () => {
    const sections = whenSections(
      [
        event({ rkey: 'a', startsAt: '2026-10-03T19:00:00Z' }),
        event({ rkey: 'b', startsAt: '2026-10-03T23:30:00Z' }),
      ],
      now,
      'UTC',
    )
    const days = agendaFromSections('en', sections, 'UTC', now)
    expect(days).toHaveLength(1)
    expect(days[0].items.map((e) => e.rkey)).toEqual(['a', 'b'])
  })

  it('has no days for no sections', () => {
    expect(agendaFromSections('en', [], 'UTC', now)).toEqual([])
  })
})

describe('agendaDays', () => {
  it('groups by calendar day in the viewer zone, keeping the caller order', () => {
    const days = agendaDays(
      'en',
      [
        event({ rkey: 'a', startsAt: '2026-09-10T19:00:00Z' }),
        event({ rkey: 'b', startsAt: '2026-09-10T21:00:00Z' }),
        event({ rkey: 'c', startsAt: '2026-09-11T18:00:00Z' }),
      ],
      'UTC',
    )
    expect(days.map((d) => d.key)).toEqual(['2026-09-10', '2026-09-11'])
    expect(days[0].items.map((e) => e.rkey)).toEqual(['a', 'b'])
    expect(days[1].items.map((e) => e.rkey)).toEqual(['c'])
  })

  it('labels the gutter as short weekday and day.month', () => {
    const [day] = agendaDays(
      'en',
      [event({ startsAt: '2026-09-10T19:00:00Z' })],
      'UTC',
    )
    expect(day.label).toBe('Thu 10.9')
  })

  it('keys the day in the viewer zone, not UTC', () => {
    const events = [event({ startsAt: '2026-09-10T23:30:00Z' })]
    expect(agendaDays('en', events, 'UTC')[0].key).toBe('2026-09-10')
    expect(agendaDays('en', events, 'Europe/Stockholm')[0].key).toBe(
      '2026-09-11',
    )
  })

  it('folds a day the list revisits back into its first group', () => {
    const days = agendaDays(
      'en',
      [
        event({ rkey: 'a', startsAt: '2026-09-10T19:00:00Z' }),
        event({ rkey: 'b', startsAt: '2026-09-11T19:00:00Z' }),
        event({ rkey: 'c', startsAt: '2026-09-10T20:00:00Z' }),
      ],
      'UTC',
    )
    expect(days.map((d) => d.key)).toEqual(['2026-09-10', '2026-09-11'])
    expect(days[0].items.map((e) => e.rkey)).toEqual(['a', 'c'])
  })

  it('puts undated events last, under their own label', () => {
    const days = agendaDays(
      'en',
      [
        event({ rkey: 'undated' }),
        event({ rkey: 'dated', startsAt: '2026-09-10T19:00:00Z' }),
        event({ rkey: 'unparseable', startsAt: 'not-a-date' }),
      ],
      'UTC',
    )
    expect(days.map((d) => d.label)).toEqual([
      'Thu 10.9',
      translate('en', AGENDA_UNDATED_KEY),
    ])
    expect(days[1].key).toBe('')
    expect(days[1].items.map((e) => e.rkey)).toEqual(['undated', 'unparseable'])
  })

  it('returns no days for no events', () => {
    expect(agendaDays('en', [], 'UTC')).toEqual([])
  })
})

describe('venueLine', () => {
  const at = (over: Partial<VenueEvent>) =>
    event({ locations: [{ name: 'Stora scenen', locality: 'Malmö' }], ...over })

  it('falls back to the room when nothing names the venue', () => {
    expect(venueLine(at({}))).toEqual({
      label: 'Stora scenen, Malmö',
      verified: false,
    })
  })

  it('prefers the sidecar venue name to the room it booked', () => {
    expect(venueLine(at({ venueName: 'Inkonst' }))).toEqual({
      label: 'Inkonst',
      verified: false,
    })
  })

  it("ticks the publisher's own claimed name, which is the line it printed", () => {
    expect(venueLine(at({}), 'Fylkingen')).toEqual({
      label: 'Fylkingen',
      verified: true,
    })
  })

  it('keeps the per-event name above the publisher, and drops the tick with it', () => {
    expect(venueLine(at({ venueName: 'FRIM' }), 'VenueCMS')).toEqual({
      label: 'FRIM',
      verified: false,
    })
  })

  it('does not tick a claim made under no name', () => {
    expect(venueLine(at({ venueName: 'Inkonst' }), null)).toEqual({
      label: 'Inkonst',
      verified: false,
    })
  })

  it('refuses to tick a room, however claimed the publisher is', () => {
    expect(venueLine(at({}), null)).toEqual({
      label: 'Stora scenen, Malmö',
      verified: false,
    })
  })

  it('reports no line at all when the record carries no location either', () => {
    expect(venueLine(event({ locations: [] }), null)).toEqual({
      label: null,
      verified: false,
    })
  })
})

describe('the agenda gutter and the year', () => {
  it('leaves the year off when the caller has no `now` to compare against', () => {
    expect(formatAgendaDay('en', new Date('2026-09-10T12:00:00Z'), 'UTC')).toBe(
      'Thu 10.9',
    )
  })

  it('says which year once a day is outside the current one', () => {
    const now = new Date('2026-09-10T12:00:00Z')
    expect(
      formatAgendaDay('en', new Date('2026-09-10T12:00:00Z'), 'UTC', now),
    ).toBe('Thu 10.9')
    expect(
      formatAgendaDay('en', new Date('2025-09-10T12:00:00Z'), 'UTC', now),
    ).toBe('Wed 10.9.25')
    expect(
      formatAgendaDay('en', new Date('2027-01-04T12:00:00Z'), 'UTC', now),
    ).toBe('Mon 4.1.27')
  })

  it('asks the year question in the viewer zone, not in UTC', () => {
    const now = new Date('2026-12-31T23:30:00Z')
    const day = new Date('2026-12-31T23:30:00Z')
    expect(formatAgendaDay('en', day, 'Europe/Stockholm', now)).toBe('Fri 1.1')
    expect(formatAgendaDay('en', day, 'UTC', now)).toBe('Thu 31.12')
  })

  it('reaches agendaDays’ labels without changing its grouping', () => {
    const now = new Date('2026-09-10T12:00:00Z')
    const events = [event({ startsAt: '2025-09-10T19:00:00Z' })]
    expect(agendaDays('en', events, 'UTC', now)[0]).toMatchObject({
      key: '2025-09-10',
      label: 'Wed 10.9.25',
    })
    expect(agendaDays('en', events, 'UTC')[0].key).toBe('2025-09-10')
  })
})

describe('formatDateTitle', () => {
  it('returns null for missing or invalid input', () => {
    expect(formatDateTitle('en', undefined, 'UTC')).toBeNull()
    expect(formatDateTitle('en', 'not-a-date', 'UTC')).toBeNull()
  })

  it('formats the date line in mixed case for the event page heading', () => {
    expect(formatDateTitle('en', '2026-07-04T20:00:00.000Z', 'UTC')).toBe(
      'Saturday 4 July 2026',
    )
  })

  it('respects the time zone', () => {
    expect(
      formatDateTitle('en', '2026-07-04T23:30:00.000Z', 'Europe/Stockholm'),
    ).toBe('Sunday 5 July 2026')
  })
})

describe('formatClock', () => {
  it('returns null for missing or invalid input', () => {
    expect(formatClock('en', undefined, 'UTC')).toBeNull()
    expect(formatClock('en', 'not-a-time', 'UTC')).toBeNull()
  })

  it('formats a single 24h time in the viewer zone', () => {
    expect(formatClock('en', '2026-07-04T18:00:00.000Z', 'UTC')).toBe('18:00')
    expect(
      formatClock('en', '2026-07-04T18:00:00.000Z', 'Europe/Stockholm'),
    ).toBe('20:00')
  })
})

describe('formatEndTime', () => {
  it('returns null for missing or invalid input', () => {
    expect(
      formatEndTime('en', '2026-07-04T20:00:00.000Z', undefined, 'UTC'),
    ).toBeNull()
    expect(
      formatEndTime('en', '2026-07-04T20:00:00.000Z', 'nope', 'UTC'),
    ).toBeNull()
  })

  it('is a bare clock when the event ends the night it starts', () => {
    expect(
      formatEndTime(
        'en',
        '2026-07-04T20:00:00.000Z',
        '2026-07-04T23:00:00.000Z',
        'UTC',
      ),
    ).toBe('23:00')
  })

  it('spells the date out for a multi-day end, like the heading range', () => {
    expect(
      formatEndTime(
        'en',
        '2026-07-04T20:00:00.000Z',
        '2026-07-06T02:00:00.000Z',
        'UTC',
      ),
    ).toBe('6 JULY 02:00')
  })

  it('keeps the clock when there is no start to make a range of', () => {
    expect(
      formatEndTime('en', undefined, '2026-07-06T02:00:00.000Z', 'UTC'),
    ).toBe('02:00')
  })

  it('compares days in the viewer zone, not UTC', () => {
    // 22:00Z–23:30Z is one UTC day but crosses midnight in Stockholm.
    expect(
      formatEndTime(
        'en',
        '2026-07-04T21:00:00.000Z',
        '2026-07-04T23:30:00.000Z',
        'Europe/Stockholm',
      ),
    ).toBe('5 JULY 01:30')
  })
})

describe('upcomingEvents', () => {
  const now = new Date('2026-07-04T12:00:00.000Z')

  it("flattens the non-past buckets in whenSections' order", () => {
    const today = event({ rkey: 't', startsAt: '2026-07-04T20:00:00.000Z' })
    const week = event({ rkey: 'w', startsAt: '2026-07-06T20:00:00.000Z' })
    const later = event({ rkey: 'l', startsAt: '2026-09-01T20:00:00.000Z' })
    const past = event({ rkey: 'p', startsAt: '2026-01-01T20:00:00.000Z' })
    expect(
      upcomingEvents([past, later, week, today], now, 'UTC').map((e) => e.rkey),
    ).toEqual(['t', 'w', 'l'])
  })

  it('keeps undated events, which the grid folds into Upcoming', () => {
    const undated = event({ rkey: 'u' })
    expect(upcomingEvents([undated], now, 'UTC').map((e) => e.rkey)).toEqual([
      'u',
    ])
  })
})

describe('coverCanCap', () => {
  const url = 'https://cdn.example/cover.jpg'

  it('accepts a cover that declares both dimensions', () => {
    expect(coverCanCap({ url, alt: '', width: 1200, height: 800 })).toBe(true)
  })

  it('refuses one that reserves no height', () => {
    expect(coverCanCap({ url, alt: '' })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 1200 })).toBe(false)
    expect(coverCanCap({ url, alt: '', height: 800 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 0, height: 800 })).toBe(false)
  })

  it('refuses a cover whose row is not worth having instead of 32rem', () => {
    expect(coverCanCap({ url, alt: '', width: 1200, height: 600 })).toBe(true)
    expect(coverCanCap({ url, alt: '', width: 1200, height: 599 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 1200, height: 400 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 2000, height: 10 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 1920, height: 1080 })).toBe(true)
    expect(coverCanCap({ url, alt: '', width: 2000, height: 1334 })).toBe(true)
    expect(coverCanCap({ url, alt: '', width: 800, height: 1200 })).toBe(true)
  })

  it('refuses the absence of a cover, which is how the chain runs out', () => {
    expect(coverCanCap(undefined)).toBe(false)
  })
})

describe('coverSizeOnLoad', () => {
  const url = 'https://img.example/artist.jpg'
  const fallback = { url, alt: '' }
  const image = { naturalWidth: 1500, naturalHeight: 1000 }

  it('reads the size a fallback never declared', () => {
    expect(
      coverSizeOnLoad({ cover: fallback, index: 1, image, loaded: null }),
    ).toEqual({ index: 1, width: 1500, height: 1000 })
  })

  it('tags the size with the candidate it came off', () => {
    expect(
      coverSizeOnLoad({ cover: fallback, index: 3, image, loaded: null }),
    ).toMatchObject({ index: 3 })
  })

  it('adds nothing for a cover that already declared both dimensions', () => {
    expect(
      coverSizeOnLoad({
        cover: { url, alt: '', width: 1200, height: 800 },
        index: 0,
        image,
        loaded: null,
      }),
    ).toBeNull()
  })

  it('replaces a half-declared size, which reserved nothing either', () => {
    expect(
      coverSizeOnLoad({
        cover: { url, alt: '', width: 1200 },
        index: 0,
        image,
        loaded: null,
      }),
    ).toEqual({ index: 0, width: 1500, height: 1000 })
  })

  it('refuses a 0, which is a failed decode rather than a measurement', () => {
    for (const broken of [
      { naturalWidth: 0, naturalHeight: 1000 },
      { naturalWidth: 1500, naturalHeight: 0 },
      { naturalWidth: 0, naturalHeight: 0 },
    ]) {
      expect(
        coverSizeOnLoad({
          cover: fallback,
          index: 0,
          image: broken,
          loaded: null,
        }),
      ).toBeNull()
    }
  })

  it('adds nothing when the size it read is the one already held', () => {
    expect(
      coverSizeOnLoad({
        cover: fallback,
        index: 1,
        image,
        loaded: { index: 1, width: 1500, height: 1000 },
      }),
    ).toBeNull()
    expect(
      coverSizeOnLoad({
        cover: fallback,
        index: 2,
        image,
        loaded: { index: 1, width: 1500, height: 1000 },
      }),
    ).toEqual({ index: 2, width: 1500, height: 1000 })
  })

  it('adds nothing where the chain has run out of candidates', () => {
    expect(
      coverSizeOnLoad({ cover: undefined, index: 9, image, loaded: null }),
    ).toBeNull()
  })
})

describe('coverWithLoadedSize', () => {
  const url = 'https://img.example/artist.jpg'
  const fallback = { url, alt: '' }
  const loaded = { index: 0, width: 1500, height: 1000 }

  it('gives a fallback the dimensions its load measured', () => {
    expect(coverWithLoadedSize(fallback, 0, loaded)).toEqual({
      url,
      alt: '',
      width: 1500,
      height: 1000,
    })
    expect(coverCanCap(coverWithLoadedSize(fallback, 0, loaded))).toBe(true)
  })

  it('leaves the cover alone until something has measured', () => {
    expect(coverWithLoadedSize(fallback, 0, null)).toEqual(fallback)
    expect(coverCanCap(coverWithLoadedSize(fallback, 0, null))).toBe(false)
  })

  it('refuses a size read off a candidate the chain has stepped past', () => {
    expect(coverWithLoadedSize(fallback, 1, loaded)).toEqual(fallback)
  })

  it("never overwrites a cover's own declared dimensions", () => {
    const declared = { url, alt: '', width: 1200, height: 800 }
    expect(coverWithLoadedSize(declared, 0, loaded)).toEqual(declared)
  })

  it('passes through the absence of a cover', () => {
    expect(coverWithLoadedSize(undefined, 0, loaded)).toBeUndefined()
  })
})

describe('descriptionClip', () => {
  const url = 'https://cdn.example/cover.jpg'
  const measured = { url, alt: '', width: 1200, height: 800 }
  const base = { hasDescription: true, expanded: false, fits: false }

  it('caps to the cover whenever the cover can carry it', () => {
    expect(descriptionClip({ ...base, cover: measured })).toBe('cover')
  })

  it('caps to a fixed height when the cover declares no dimensions', () => {
    expect(descriptionClip({ ...base, cover: { url, alt: '' } })).toBe('height')
  })

  it('hands the fallback back to the cover once its load has measured', () => {
    const fallback = { url, alt: '' }
    const measuredOnLoad = { index: 0, width: 2000, height: 1334 }
    expect(descriptionClip({ ...base, cover: fallback })).toBe('height')
    expect(
      descriptionClip({
        ...base,
        cover: coverWithLoadedSize(fallback, 0, measuredOnLoad),
      }),
    ).toBe('cover')
  })

  it('keeps the fixed cap for a fallback that loads as a banner', () => {
    expect(
      descriptionClip({
        ...base,
        cover: coverWithLoadedSize({ url, alt: '' }, 0, {
          index: 0,
          width: 2100,
          height: 700,
        }),
      }),
    ).toBe('height')
  })

  it('caps to a fixed height with no cover at all', () => {
    expect(descriptionClip({ ...base, cover: undefined })).toBe('height')
  })

  it('caps a letterbox to a height rather than to a few-line strip', () => {
    for (const flat of [
      { width: 2000, height: 10 },
      { width: 1200, height: 400 },
    ]) {
      expect(
        descriptionClip({ ...base, cover: { url, alt: '', ...flat } }),
      ).toBe('height')
    }
  })

  it('lifts every cap once the reader has expanded', () => {
    expect(descriptionClip({ ...base, cover: measured, expanded: true })).toBe(
      'none',
    )
    expect(descriptionClip({ ...base, cover: undefined, expanded: true })).toBe(
      'none',
    )
  })

  it('lifts every cap once a measurement says the prose fits', () => {
    expect(descriptionClip({ ...base, cover: measured, fits: true })).toBe(
      'none',
    )
    expect(descriptionClip({ ...base, cover: undefined, fits: true })).toBe(
      'none',
    )
  })

  it('caps nothing when there is no description to cap', () => {
    expect(
      descriptionClip({ ...base, hasDescription: false, cover: measured }),
    ).toBe('none')
    expect(
      descriptionClip({ ...base, hasDescription: false, cover: undefined }),
    ).toBe('none')
  })
})

describe('clipVerdict', () => {
  const clipping = { overflowY: 'hidden' }

  it('reads an overflow off the box it is given', () => {
    expect(
      clipVerdict({ ...clipping, scrollHeight: 900, clientHeight: 400 }),
    ).toBe(true)
  })

  it('allows a pixel of slack before calling it an overflow', () => {
    expect(
      clipVerdict({ ...clipping, scrollHeight: 401, clientHeight: 400 }),
    ).toBe(false)
    expect(
      clipVerdict({ ...clipping, scrollHeight: 402, clientHeight: 400 }),
    ).toBe(true)
  })

  it('declines to answer where no clip is in effect', () => {
    expect(
      clipVerdict({
        overflowY: 'visible',
        scrollHeight: 900,
        clientHeight: 900,
      }),
    ).toBe(null)
    expect(
      clipVerdict({ overflowY: 'auto', scrollHeight: 900, clientHeight: 400 }),
    ).toBe(null)
  })
})

describe('clipVerdictIsFinal', () => {
  it('holds back a "it fits" measured against a fallback face', () => {
    expect(clipVerdictIsFinal(false, false)).toBe(false)
    expect(clipVerdictIsFinal(false, true)).toBe(true)
  })

  it('reports an overflow straight away, fonts or no fonts', () => {
    expect(clipVerdictIsFinal(true, false)).toBe(true)
    expect(clipVerdictIsFinal(true, true)).toBe(true)
  })
})

describe('recoverClippedScroll', () => {
  it('pulls a scrolled-away box back to its top and says so', () => {
    const box = { scrollTop: 120 }
    expect(recoverClippedScroll(box)).toBe(true)
    expect(box.scrollTop).toBe(0)
  })

  it('leaves a box that never moved alone', () => {
    const box = { scrollTop: 0 }
    expect(recoverClippedScroll(box)).toBe(false)
    expect(box.scrollTop).toBe(0)
  })
})

describe('formatTimeAgo', () => {
  const now = new Date('2026-11-08T12:00:00.000Z')

  it('labels recency in the News rail’s units', () => {
    expect(formatTimeAgo('en', '2026-11-08T11:59:30.000Z', now)).toBe(
      'just now',
    )
    expect(formatTimeAgo('en', '2026-11-08T11:59:00.000Z', now)).toBe(
      '1 min ago',
    )
    expect(formatTimeAgo('en', '2026-11-08T11:48:00.000Z', now)).toBe(
      '12 mins ago',
    )
    expect(formatTimeAgo('en', '2026-11-08T09:00:00.000Z', now)).toBe(
      '3 hours ago',
    )
    expect(formatTimeAgo('en', '2026-11-06T12:00:00.000Z', now)).toBe(
      '2 days ago',
    )
    expect(formatTimeAgo('en', '2026-10-25T12:00:00.000Z', now)).toBe(
      '2 weeks ago',
    )
    expect(formatTimeAgo('en', '2026-08-08T12:00:00.000Z', now)).toBe(
      '3 months ago',
    )
    expect(formatTimeAgo('en', '2024-11-01T12:00:00.000Z', now)).toBe(
      '2 years ago',
    )
  })

  it('never prints a count that should have rolled into the next unit', () => {
    expect(formatTimeAgo('en', '2025-11-11T12:00:00.000Z', now)).toBe(
      '11 months ago',
    )
    expect(formatTimeAgo('en', '2025-11-07T12:00:00.000Z', now)).toBe(
      '1 year ago',
    )
  })

  it('calls a post from the future "just now" rather than counting back', () => {
    expect(formatTimeAgo('en', '2026-11-08T12:02:00.000Z', now)).toBe(
      'just now',
    )
  })

  it('refuses a timestamp it cannot parse', () => {
    expect(formatTimeAgo('en', 'soon', now)).toBeNull()
    expect(formatTimeAgo('en', '', now)).toBeNull()
  })
})

describe('eventStatusNote: a status token off an untrusted record', () => {
  it('returns a string for every inherited Object member name', () => {
    for (const token of [
      '__proto__',
      'toString',
      'constructor',
      'hasOwnProperty',
      'valueOf',
      'prototype',
    ]) {
      const note = eventStatusNote(
        'en',
        `community.lexicon.calendar.event#${token}`,
      )
      expect(typeof note, token).toBe('string')
      expect(note, token).toBe(token)
      expect(() => note?.toUpperCase()).not.toThrow()
    }
  })

  it('still translates the statuses it does know', () => {
    expect(
      eventStatusNote('sv', 'community.lexicon.calendar.event#cancelled'),
    ).toBe('inställt')
    expect(
      eventStatusNote('de', 'community.lexicon.calendar.event#postponed'),
    ).toBe('verschoben')
  })
})

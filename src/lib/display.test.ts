import { describe, expect, it } from 'vitest'
import { translate } from '#/lib/i18n/translate'
import {
  AGENDA_UNDATED_KEY,
  agendaDays,
  agendaUpcomingFirst,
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
    // The media cid is unusable, so the only candidate is the artist image
    // — with empty alt and no dimensions from the dropped cover.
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
    // app.venuecms.com sends `cross-origin-resource-policy: same-origin` on
    // these, so loading them from here is what VEN-1051 fixed. Every artist
    // image in the index is one of them.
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
    // Keys, not words, since VEN-1096: the section headings are translated by
    // the component that renders them, which is what keeps whenSections usable
    // from the cached server reads.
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

  it('returns no sections for no events', () => {
    expect(whenSections([], now, 'UTC')).toEqual([])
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
    // 23:30 UTC is already the next day in Stockholm, so the same record
    // belongs to a different row of the agenda for a viewer there.
    const events = [event({ startsAt: '2026-09-10T23:30:00Z' })]
    expect(agendaDays('en', events, 'UTC')[0].key).toBe('2026-09-10')
    expect(agendaDays('en', events, 'Europe/Stockholm')[0].key).toBe(
      '2026-09-11',
    )
  })

  it('folds a day the list revisits back into its first group', () => {
    // A list that is not sorted by day must not print the same date twice
    // with the rows split between them.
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
    // VEN-1027's case, and the one that makes the tick's rule narrow: a
    // VenueCMS site with no atproto account publishes through the shared
    // venuecms.com identity. Titling the card with the claimed aggregator
    // would undo VEN-1027 outright, and ticking the site's own name would
    // transfer the aggregator's claim to a venue nobody verified.
    expect(venueLine(at({ venueName: 'FRIM' }), 'VenueCMS')).toEqual({
      label: 'FRIM',
      verified: false,
    })
  })

  it('does not tick a claim made under no name', () => {
    // A presence record can be a url or a description alone. The claim is
    // real but it printed nothing, so the line is somebody else's name.
    expect(venueLine(at({ venueName: 'Inkonst' }), null)).toEqual({
      label: 'Inkonst',
      verified: false,
    })
  })

  it('refuses to tick a room, however claimed the publisher is', () => {
    // The case the tick would otherwise get wrong: a claimed aggregator
    // publishing an event whose only name on the card is the room.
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

describe('agendaUpcomingFirst', () => {
  const now = new Date('2026-10-03T12:00:00Z')

  it('opens on what is coming, not on the oldest thing in the list', () => {
    // The Saved page's own order: composeSaved sorts ascending by start, so
    // the raw list leads with history.
    const ordered = agendaUpcomingFirst(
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
    expect(ordered.map((e) => e.rkey)).toEqual([
      'today',
      'week',
      'later',
      'past',
      'long-past',
    ])
  })

  it('is whenSections’ order flattened, so the two pages agree', () => {
    // The grid and the agenda show the same saved list; the day a reader
    // scrolls to must not depend on which one they opened.
    const events = [
      event({ rkey: 'past', startsAt: '2026-10-01T20:00:00Z' }),
      event({ rkey: 'today', startsAt: '2026-10-03T20:00:00Z' }),
      event({ rkey: 'undated' }),
    ]
    expect(agendaUpcomingFirst(events, now, 'UTC').map((e) => e.rkey)).toEqual(
      whenSections(events, now, 'UTC').flatMap((s) =>
        s.items.map((e) => e.rkey),
      ),
    )
  })

  it('keeps an already-ordered list alone, and copes with an empty one', () => {
    expect(agendaUpcomingFirst([], now, 'UTC')).toEqual([])
    const upcoming = [event({ rkey: 'a', startsAt: '2026-10-03T20:00:00Z' })]
    expect(agendaUpcomingFirst(upcoming, now, 'UTC')).toEqual(upcoming)
  })
})

describe('the agenda gutter and the year', () => {
  it('leaves the year off when the caller has no `now` to compare against', () => {
    // The frames' label, for a list that cannot reach another year.
    expect(formatAgendaDay('en', new Date('2026-09-10T12:00:00Z'), 'UTC')).toBe(
      'Thu 10.9',
    )
  })

  it('says which year once a day is outside the current one', () => {
    // The Saved page keeps events from any year, and the grid it replaced
    // printed the full date on every card. A bare "10.9" there is ambiguous
    // by exactly the amount that matters.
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
    // 23:30 UTC on 31 December is already next year in Stockholm, so the
    // comparison has to run in the same zone the label is formatted in.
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
  // Whether a cover can carry the description's cap (VEN-1046). The cap is
  // the height of the grid row the cover sits in, which only exists before
  // the image loads if the element reserves it — and only declared
  // dimensions do that.
  const url = 'https://cdn.example/cover.jpg'

  it('accepts a cover that declares both dimensions', () => {
    expect(coverCanCap({ url, alt: '', width: 1200, height: 800 })).toBe(true)
  })

  it('refuses one that reserves no height', () => {
    // An artist-image fallback is published as a bare path, and the
    // record's own image carries dimensions only when it declared an
    // aspectRatio — such a cover is 0px tall until its bytes arrive, so a
    // description capped to it would be clipped to nothing for the length
    // of the load. Only for that length, though: coverWithLoadedSize hands
    // it the size its load measured, and this then accepts it.
    expect(coverCanCap({ url, alt: '' })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 1200 })).toBe(false)
    expect(coverCanCap({ url, alt: '', height: 800 })).toBe(false)
    // A zero is not a reservation either — it yields no aspect ratio.
    expect(coverCanCap({ url, alt: '', width: 0, height: 800 })).toBe(false)
  })

  it('refuses a cover whose row is not worth having instead of 32rem', () => {
    // The floor is 2:1, recalibrated by VEN-1065 now that a refusal buys
    // the fixed cap rather than no cap at all: ~334px of prose in the
    // narrow column against the fixed cap's 512, where 3:1 is ~223 and 6:1
    // ~110 (FLATTEST_CAPPING_COVER). It also still does the job it was
    // introduced for — a record's aspectRatio is unbounded input, so a
    // declared 2000x10 must not cap the description to nothing.
    expect(coverCanCap({ url, alt: '', width: 1200, height: 600 })).toBe(true)
    expect(coverCanCap({ url, alt: '', width: 1200, height: 599 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 1200, height: 400 })).toBe(false)
    expect(coverCanCap({ url, alt: '', width: 2000, height: 10 })).toBe(false)
    // Everything a camera actually produces clears it, which is the point:
    // 16:9 and 3:2 are the shapes real covers and press photos come in.
    expect(coverCanCap({ url, alt: '', width: 1920, height: 1080 })).toBe(true)
    expect(coverCanCap({ url, alt: '', width: 2000, height: 1334 })).toBe(true)
    // Taller than wide is never in question.
    expect(coverCanCap({ url, alt: '', width: 800, height: 1200 })).toBe(true)
  })

  it('refuses the absence of a cover, which is how the chain runs out', () => {
    // eventCoverCandidates returns [] for an event with no image and no
    // artist art, and `covers.at(i)` runs off the end once every candidate
    // has failed to load.
    expect(coverCanCap(undefined)).toBe(false)
  })
})

describe('coverSizeOnLoad', () => {
  // What a loaded hero adds to the route's state, which is how a cover that
  // declares no dimensions comes to carry the row cap at all (VEN-1065).
  // The sidecar publishes an artist image as a bare path, so the size can
  // only be learned from the bytes.
  const url = 'https://img.example/artist.jpg'
  const fallback = { url, alt: '' }
  const image = { naturalWidth: 1500, naturalHeight: 1000 }

  it('reads the size a fallback never declared', () => {
    expect(
      coverSizeOnLoad({ cover: fallback, index: 1, image, loaded: null }),
    ).toEqual({ index: 1, width: 1500, height: 1000 })
  })

  it('tags the size with the candidate it came off', () => {
    // The index is what makes the size unusable once the chain has stepped
    // past it — see coverWithLoadedSize.
    expect(
      coverSizeOnLoad({ cover: fallback, index: 3, image, loaded: null }),
    ).toMatchObject({ index: 3 })
  })

  it('adds nothing for a cover that already declared both dimensions', () => {
    // It has reserved its height since the server's frame, so its natural
    // size can only agree with the row it is already sizing.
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
    // Neither attribute alone gives the element an aspect ratio.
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
    // Two callers for one load — the element's `load` event and the mount
    // check for a hero that loaded before hydration — and only the first of
    // them is a change.
    expect(
      coverSizeOnLoad({
        cover: fallback,
        index: 1,
        image,
        loaded: { index: 1, width: 1500, height: 1000 },
      }),
    ).toBeNull()
    // The same pixels off a different candidate still are: the row the cap
    // reads is the one this index's element sizes.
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
  // The cover as the layout knows it: the candidate plus whatever its load
  // measured (VEN-1065). One object for the element and for the cap, so the
  // two cannot disagree about which image is on screen.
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
    // Which is the whole point: it can now carry the row cap.
    expect(coverCanCap(coverWithLoadedSize(fallback, 0, loaded))).toBe(true)
  })

  it('leaves the cover alone until something has measured', () => {
    expect(coverWithLoadedSize(fallback, 0, null)).toEqual(fallback)
    expect(coverCanCap(coverWithLoadedSize(fallback, 0, null))).toBe(false)
  })

  it('refuses a size read off a candidate the chain has stepped past', () => {
    // A dead blob steps the route down to an artist image, and carrying the
    // blob's dimensions over would cap the description to a row height no
    // element on the page has. The tag is what makes that unrepresentable
    // rather than something every coverIndex write must remember to clear.
    expect(coverWithLoadedSize(fallback, 1, loaded)).toEqual(fallback)
  })

  it("never overwrites a cover's own declared dimensions", () => {
    // The record's aspectRatio is what the row was reserved from before the
    // bytes arrived; a load must not move the cap out from under prose
    // already capped to it.
    const declared = { url, alt: '', width: 1200, height: 800 }
    expect(coverWithLoadedSize(declared, 0, loaded)).toEqual(declared)
  })

  it('passes through the absence of a cover', () => {
    expect(coverWithLoadedSize(undefined, 0, loaded)).toBeUndefined()
  })
})

describe('descriptionClip', () => {
  // Which cap holds the description back (VEN-1065). coverCanCap above
  // decides only whether the *row-height* one is available; what this adds
  // is that its refusal falls through to a fixed cap rather than to no cap
  // at all.
  const url = 'https://cdn.example/cover.jpg'
  const measured = { url, alt: '', width: 1200, height: 800 }
  const base = { hasDescription: true, expanded: false, fits: false }

  it('caps to the cover whenever the cover can carry it', () => {
    // The better of the two: the cut lands on the image's bottom edge,
    // which is an edge the design already draws.
    expect(descriptionClip({ ...base, cover: measured })).toBe('cover')
  })

  it('caps to a fixed height when the cover declares no dimensions', () => {
    // VEN-1065 itself: the Fylkingen festival listing carries no image on
    // its record, so its hero is an artist-image fallback out of the extras
    // sidecar and eventCoverCandidates attaches no dimensions to those.
    // That used to mean no clip and no Read more over 5,000 characters of
    // programme.
    expect(descriptionClip({ ...base, cover: { url, alt: '' } })).toBe('height')
  })

  it('hands the fallback back to the cover once its load has measured', () => {
    // The fixed cap covers the load and no more. What the fallback lacked
    // was a *declaration*, not a size, so the route passes its cover
    // through coverWithLoadedSize and the row cap — the better cut — takes
    // over the moment the bytes make that row height real.
    //
    // 2000x1334 because that is the actual hero VEN-1065 was reported
    // against: the Paul Purgas photo out of Fylkingen's sidecar, a 3:2
    // press shot standing in for an event that published no cover.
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
    // A measurement is not an argument for the row cap, only an input to
    // one, and coverCanCap's floor reads a learned size exactly as it reads
    // a declared one. The floor is what bounds what a promotion can cost
    // the reader: a 3:1 publicity shot would take a nineteen-line cap down
    // to eight at the moment it painted, where 3:2 costs about two and a
    // half lines for a cut on the cover's own edge.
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
    // Nothing to measure rather than something unmeasurable, but the
    // reader's problem is the same one — so it gets the same answer instead
    // of a third branch.
    expect(descriptionClip({ ...base, cover: undefined })).toBe('height')
  })

  it('caps a letterbox to a height rather than to a few-line strip', () => {
    // coverCanCap's floor, and the reason it could be raised to 2:1: the
    // refusal used to leave the prose uncapped, so the floor had to be as
    // conservative as "never fewer than one line". It now buys the fixed
    // cap, so a banner's eight-line row loses to 32rem instead.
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
    // `fits` is one-way per event, so this is final: holding the body in
    // its split shape for a clip that hides not one word strands the lineup
    // at the image's bottom edge under a column of nothing.
    expect(descriptionClip({ ...base, cover: measured, fits: true })).toBe(
      'none',
    )
    expect(descriptionClip({ ...base, cover: undefined, fits: true })).toBe(
      'none',
    )
  })

  it('caps nothing when there is no description to cap', () => {
    // Markdown draws no container for whitespace-only prose, so splitting
    // the body's rows for one would leave the narrow column's first row
    // empty and start the lineup at the cover's bottom edge.
    expect(
      descriptionClip({ ...base, hasDescription: false, cover: measured }),
    ).toBe('none')
    expect(
      descriptionClip({ ...base, hasDescription: false, cover: undefined }),
    ).toBe('none')
  })
})

describe('clipVerdict', () => {
  // What the capped prose box's geometry says about its own clip
  // (VEN-1046) — the one thing on this page still read from the DOM, and
  // what decides whether there is a "Read more" to offer.
  const clipping = { overflowY: 'hidden' }

  it('reads an overflow off the box it is given', () => {
    expect(
      clipVerdict({ ...clipping, scrollHeight: 900, clientHeight: 400 }),
    ).toBe(true)
  })

  it('allows a pixel of slack before calling it an overflow', () => {
    // A fractional line height rounds the scroll height up past the client
    // height in a box that is hiding nothing, which would put a Read more
    // on prose with nothing more to read.
    expect(
      clipVerdict({ ...clipping, scrollHeight: 401, clientHeight: 400 }),
    ).toBe(false)
    expect(
      clipVerdict({ ...clipping, scrollHeight: 402, clientHeight: 400 }),
    ).toBe(true)
  })

  it('declines to answer where no clip is in effect', () => {
    // Below lg the cover is above the prose and every capping class opts
    // out, so the heights match because nothing is clipping — not because
    // the prose fits. Answered `false` it would latch the route's one-way
    // `fits`: load a phone-width window, widen it past lg, and the
    // description would never be capped again.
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
  // Which verdicts may latch the cap off (VEN-1046). `fits` is one-way per
  // event, so the direction that switches the cap off has to be measured
  // against the face the reader will actually get.
  it('holds back a "it fits" measured against a fallback face', () => {
    // Cold cache, a description just inside the cover's height: measured in
    // the fallback it fits, the cap comes off, the webfont swaps in under
    // `font-display: swap` and the prose outgrows the cover — with nothing
    // still observing it to cap it again.
    expect(clipVerdictIsFinal(false, false)).toBe(false)
    expect(clipVerdictIsFinal(false, true)).toBe(true)
  })

  it('reports an overflow straight away, fonts or no fonts', () => {
    // It latches nothing — `fits` stays where it already was — and the cap
    // staying on is what keeps the box under observation for the swap.
    expect(clipVerdictIsFinal(true, false)).toBe(true)
    expect(clipVerdictIsFinal(true, true)).toBe(true)
  })
})

describe('recoverClippedScroll', () => {
  // A clipped description is `overflow: hidden`, which takes the scrollbar
  // away but not the scrollport (VEN-1046): tabbing to a markdown link below
  // the cut, or find-in-page matching clipped text, scrolls the box down to
  // it — and a reader has no way to scroll a hidden box back.

  it('pulls a scrolled-away box back to its top and says so', () => {
    // Said so, because the caller's answer to it is to expand: the top of
    // the prose comes back and what was scrolled to is on screen.
    const box = { scrollTop: 120 }
    expect(recoverClippedScroll(box)).toBe(true)
    expect(box.scrollTop).toBe(0)
  })

  it('leaves a box that never moved alone', () => {
    // Which is also what ends the recovery: it is bound to the box's scroll
    // event, so putting the box back fires it again — and a second pass
    // over a box already at its top answers false and expands nothing.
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
    // 362 days at 30-day months is "12 months ago" — a label no reading of
    // the ladder should produce. A month is a twelfth of the year instead.
    expect(formatTimeAgo('en', '2025-11-11T12:00:00.000Z', now)).toBe(
      '11 months ago',
    )
    expect(formatTimeAgo('en', '2025-11-07T12:00:00.000Z', now)).toBe(
      '1 year ago',
    )
  })

  it('calls a post from the future "just now" rather than counting back', () => {
    // Clock skew between the poster's device and this server is small and
    // common; a negative count would wear it on the card.
    expect(formatTimeAgo('en', '2026-11-08T12:02:00.000Z', now)).toBe(
      'just now',
    )
  })

  it('refuses a timestamp it cannot parse', () => {
    expect(formatTimeAgo('en', 'soon', now)).toBeNull()
    expect(formatTimeAgo('en', '', now)).toBeNull()
  })
})

// VEN-1096 review follow-up: `status` is an open string in the lexicon, so the
// token after the `#` comes off somebody else's record. Looked up in a plain
// object it reached Object.prototype — `#toString` resolved to the function
// and this returned a non-string, which threw "Objects are not valid as a
// React child" on the event page and `toUpperCase is not a function` out of
// /api/feed.xml.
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
      // Printed as written, which is the documented fallback for a status
      // this app does not know.
      expect(note, token).toBe(token)
      // And the two things the callers do with it cannot throw.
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

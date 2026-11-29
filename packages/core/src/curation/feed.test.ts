import { describe, expect, it } from 'vitest'
import {
  UPCOMING_FEED_WINDOW_MS,
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  dedupeFeedEvents,
  keepInUpcomingFeed,
  savedCandidateUris,
} from './feed.ts'
import { eventCollections } from '../events/parse.ts'
import type { VenueEvent } from '../events/types.ts'

function event(rkey: string, did: string, startsAt?: string): VenueEvent {
  return {
    uri: `at://${did}/community.lexicon.calendar.event/${rkey}`,
    did,
    rkey,
    name: `Event ${rkey}`,
    createdAt: '2026-09-01T00:00:00.000Z',
    startsAt,
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

const VENUE_A = 'did:plc:venue-a'
const VENUE_B = 'did:plc:venue-b'

describe('composeFeed', () => {
  it('returns only saved events and events from followed venues', () => {
    const savedEvent = event('saved1', VENUE_B, '2026-10-05T20:00:00Z')
    const followedEvent = event('fromA', VENUE_A, '2026-10-06T20:00:00Z')
    const other = event('other', VENUE_B, '2026-10-07T20:00:00Z')
    const feed = composeFeed(
      [other, followedEvent, savedEvent],
      [savedEvent.uri],
      [VENUE_A],
    )
    expect(feed.map((f) => f.event.rkey)).toEqual(['saved1', 'fromA'])
  })

  it('tags each item with every reason that applies', () => {
    const both = event('both', VENUE_A, '2026-10-05T20:00:00Z')
    const feed = composeFeed([both], [both.uri], [VENUE_A], {
      activityUris: [both.uri],
    })
    expect(feed[0]?.reasons).toEqual(['saved', 'following', 'friends'])
  })

  it('includes an event a friend is going to, from no venue you follow (VEN-1017)', () => {
    const friendEvent = event('friends1', VENUE_B, '2026-10-05T20:00:00Z')
    const other = event('other', VENUE_B, '2026-10-07T20:00:00Z')
    const feed = composeFeed([other, friendEvent], [], [], {
      activityUris: [friendEvent.uri],
    })
    expect(feed.map((f) => f.event.rkey)).toEqual(['friends1'])
    expect(feed[0]?.reasons).toEqual(['friends'])
  })

  it('matches friend activity by (did, rkey), like a bookmark does', () => {
    const stored = event('e1', VENUE_B, '2026-10-05T20:00:00Z')
    const variant = `at://${VENUE_B}/events.smokesignal.calendar.event/e1`
    const feed = composeFeed([stored], [], [VENUE_B], {
      activityUris: [variant],
    })
    expect(feed.map((f) => f.reasons)).toEqual([['following', 'friends']])
  })

  it('ignores friend uris that are not record references', () => {
    const stored = event('e1', VENUE_B, '2026-10-05T20:00:00Z')
    const feed = composeFeed([stored], [], [], {
      activityUris: ['https://example.test/e1'],
    })
    expect(feed).toEqual([])
  })

  it('shows one card for a record the store holds under two collections', () => {
    const [a, b] = eventCollections()
    const stored = (collection: string): VenueEvent => ({
      ...event('e1', VENUE_A, '2026-10-05T20:00:00Z'),
      uri: `at://${VENUE_A}/${collection}/e1`,
    })
    const feed = composeFeed([stored(a), stored(b)], [], [VENUE_A])
    expect(feed).toHaveLength(1)
    expect(feed[0]?.reasons).toEqual(['following'])
  })

  it('does not put an event already over in the feed on a friend’s account', () => {
    const now = Date.parse('2026-10-10T00:00:00Z')
    const past = event('past', VENUE_B, '2026-10-05T20:00:00Z')
    expect(
      composeFeed([past], [], [], { activityUris: [past.uri] }, now),
    ).toEqual([])
    expect(
      composeFeed(
        [past],
        [past.uri],
        [],
        { activityUris: [past.uri] },
        now,
      ).map((f) => f.reasons),
    ).toEqual([['saved']])
  })

  it('keeps a friend’s event that is upcoming, running, or undated', () => {
    const now = Date.parse('2026-10-10T00:00:00Z')
    const soon = event('soon', VENUE_B, '2026-10-20T20:00:00Z')
    const running: VenueEvent = {
      ...event('running', VENUE_B, '2026-10-09T20:00:00Z'),
      endsAt: '2026-10-17T20:00:00Z',
    }
    const undated = event('undated', VENUE_B)
    const uris = [soon.uri, running.uri, undated.uri]
    expect(
      composeFeed(
        [soon, running, undated],
        [],
        [],
        { activityUris: uris },
        now,
      ).map((f) => f.event.rkey),
    ).toEqual(['running', 'soon', 'undated'])
  })

  it('keeps a friend’s show that started tonight and carries no end', () => {
    const started = event('tonight', VENUE_B, '2026-10-10T20:00:00Z')
    const duringIt = Date.parse('2026-10-10T22:30:00Z')
    expect(
      composeFeed(
        [started],
        [],
        [],
        { activityUris: [started.uri] },
        duringIt,
      ).map((f) => f.event.rkey),
    ).toEqual(['tonight'])
    const later = Date.parse('2026-10-12T20:00:00Z')
    expect(
      composeFeed([started], [], [], { activityUris: [started.uri] }, later),
    ).toEqual([])
  })

  it('drops a friend’s show once its own endsAt has passed', () => {
    const show: VenueEvent = {
      ...event('show', VENUE_B, '2026-10-10T19:00:00Z'),
      endsAt: '2026-10-10T22:00:00Z',
    }
    const during = Date.parse('2026-10-10T21:00:00Z')
    expect(
      composeFeed([show], [], [], { activityUris: [show.uri] }, during).map(
        (f) => f.event.rkey,
      ),
    ).toEqual(['show'])
    const after = Date.parse('2026-10-11T09:00:00Z')
    expect(
      composeFeed([show], [], [], { activityUris: [show.uri] }, after),
    ).toEqual([])
  })

  it('keeps an all-day event on its own day', () => {
    const allDay: VenueEvent = {
      ...event('allday', VENUE_B, '2026-10-10'),
      endsAt: '2026-10-10',
    }
    const duringTheDay = Date.parse('2026-10-10T15:00:00Z')
    expect(
      composeFeed(
        [allDay],
        [],
        [],
        { activityUris: [allDay.uri] },
        duringTheDay,
      ).map((f) => f.event.rkey),
    ).toEqual(['allday'])
    const pacificEvening = Date.parse('2026-10-11T01:00:00Z')
    expect(
      composeFeed(
        [allDay],
        [],
        [],
        { activityUris: [allDay.uri] },
        pacificEvening,
      ),
    ).toHaveLength(1)
    const wellAfter = Date.parse('2026-10-12T15:00:00Z')
    expect(
      composeFeed([allDay], [], [], { activityUris: [allDay.uri] }, wellAfter),
    ).toEqual([])
  })

  it('keeps a multi-day all-day run through its own last day', () => {
    const festival: VenueEvent = {
      ...event('festival', VENUE_B, '2026-10-10'),
      endsAt: '2026-10-12',
    }
    for (const at of [
      '2026-10-11T01:00:00Z', // evening of the 10th, Pacific
      '2026-10-12T10:00:00Z', // its own last day
      '2026-10-13T01:00:00Z', // evening of the 12th, Pacific
    ]) {
      expect(
        composeFeed(
          [festival],
          [],
          [],
          { activityUris: [festival.uri] },
          Date.parse(at),
        ),
      ).toHaveLength(1)
    }
    const over = Date.parse('2026-10-15T12:00:00Z')
    expect(
      composeFeed([festival], [], [], { activityUris: [festival.uri] }, over),
    ).toEqual([])
  })

  it('allows for a timed end that names no zone', () => {
    const zoneless: VenueEvent = {
      ...event('zoneless', VENUE_B, '2026-10-10T19:00:00'),
      endsAt: '2026-10-10T22:00:00',
    }
    const nextMorning = Date.parse('2026-10-11T06:00:00Z')
    expect(
      composeFeed(
        [zoneless],
        [],
        [],
        { activityUris: [zoneless.uri] },
        nextMorning,
      ),
    ).toHaveLength(1)
    for (const z of ['Z', 'z']) {
      const zoned: VenueEvent = {
        ...event(`zoned${z}`, VENUE_B, `2026-10-10T19:00:00${z}`),
        endsAt: `2026-10-10T22:00:00${z}`,
      }
      expect(
        composeFeed(
          [zoned],
          [],
          [],
          { activityUris: [zoned.uri] },
          nextMorning,
        ),
      ).toEqual([])
    }
  })

  it('trusts an explicit end over a start it disagrees with', () => {
    const now = Date.parse('2026-10-10T00:00:00Z')
    const broken: VenueEvent = {
      ...event('broken', VENUE_B, '2026-10-20T20:00:00Z'),
      endsAt: '2019-01-01T00:00:00Z',
    }
    expect(
      composeFeed([broken], [], [], { activityUris: [broken.uri] }, now).map(
        (f) => f.event.rkey,
      ),
    ).toEqual(['broken'])
    const endedOnly: VenueEvent = {
      ...event('ended', VENUE_B),
      endsAt: '2019-01-01T00:00:00Z',
    }
    expect(
      composeFeed([endedOnly], [], [], { activityUris: [endedOnly.uri] }, now),
    ).toEqual([])
  })

  it('allows for a zoneless end on a record with no start', () => {
    const endOnly: VenueEvent = {
      ...event('endonly', VENUE_B),
      endsAt: '2026-10-10',
    }
    const pacificEvening = Date.parse('2026-10-11T01:00:00Z')
    expect(
      composeFeed(
        [endOnly],
        [],
        [],
        { activityUris: [endOnly.uri] },
        pacificEvening,
      ),
    ).toHaveLength(1)
    const wellAfter = Date.parse('2026-10-14T12:00:00Z')
    expect(
      composeFeed(
        [endOnly],
        [],
        [],
        { activityUris: [endOnly.uri] },
        wellAfter,
      ),
    ).toEqual([])
  })

  it('filters nothing without a clock, so the other legs stay pure', () => {
    const past = event('past', VENUE_B, '2020-01-01T20:00:00Z')
    expect(
      composeFeed([past], [], [], { activityUris: [past.uri] }).map(
        (f) => f.reasons,
      ),
    ).toEqual([['friends']])
  })
  it('sorts by start time with saved winning ties', () => {
    const at = '2026-10-05T20:00:00Z'
    const fromVenue = event('venue', VENUE_A, at)
    const saved = event('saved', VENUE_B, at)
    const earlier = event('early', VENUE_A, '2026-10-04T20:00:00Z')
    const feed = composeFeed(
      [fromVenue, saved, earlier],
      [saved.uri],
      [VENUE_A],
    )
    expect(feed.map((f) => f.event.rkey)).toEqual(['early', 'saved', 'venue'])
  })

  it('orders by parsed instant, not raw string, across timezone offsets', () => {
    const offset = event('offset', VENUE_A, '2026-10-05T20:00:00+02:00')
    const zulu = event('zulu', VENUE_A, '2026-10-05T19:00:00Z')
    const feed = composeFeed([zulu, offset], [], [VENUE_A])
    expect(feed.map((f) => f.event.rkey)).toEqual(['offset', 'zulu'])
  })

  it('sinks undated events to the end, matching the index route', () => {
    const dated = event('dated', VENUE_A, '2026-10-05T20:00:00Z')
    const undated = event('undated', VENUE_A)
    const emptyStart = event('empty', VENUE_A, '')
    const feed = composeFeed([undated, emptyStart, dated], [], [VENUE_A])
    expect(feed[0]?.event.rkey).toBe('dated')
    expect(feed.map((f) => f.event.rkey)).toHaveLength(3)
  })

  it('matches saved bookmarks by did and rkey across collection variants', () => {
    const stored = event('abc', VENUE_A, '2026-10-05T20:00:00Z')
    const savedUri = `at://${VENUE_A}/events.smokesignal.calendar.event/abc`
    const feed = composeFeed([stored], [savedUri], [])
    expect(feed.map((f) => f.event.rkey)).toEqual(['abc'])
    expect(feed[0]?.reasons).toEqual(['saved'])
  })

  it('ignores saved uris that are not in the store', () => {
    const feed = composeFeed(
      [event('e1', VENUE_A, '2026-10-05T20:00:00Z')],
      ['https://example.com/not-an-event'],
      [],
    )
    expect(feed).toEqual([])
  })
})

describe('composeFeed friend-published leg (VEN-1086)', () => {
  const FRIEND = 'did:plc:friend'
  const NOW = Date.parse('2026-10-05T12:00:00Z')

  it('includes an event published by someone the viewer follows', () => {
    const theirs = event('theirs', FRIEND, '2026-10-06T20:00:00Z')
    const other = event('other', VENUE_B, '2026-10-06T20:00:00Z')
    const feed = composeFeed(
      [other, theirs],
      [],
      [],
      { publisherDids: [FRIEND] },
      NOW,
    )
    expect(feed.map((f) => f.event.rkey)).toEqual(['theirs'])
    expect(feed[0]?.reasons).toEqual(['friends'])
  })

  it('matches by publisher DID, under every collection variant', () => {
    const stored = eventCollections().map((collection, i) => ({
      ...event(`e${i}`, FRIEND, '2026-10-06T20:00:00Z'),
      uri: `at://${FRIEND}/${collection}/e${i}`,
    }))
    const feed = composeFeed(stored, [], [], { publisherDids: [FRIEND] }, NOW)
    expect(feed).toHaveLength(stored.length)
    for (const item of feed) expect(item.reasons).toEqual(['friends'])
  })

  it('carries one badge whichever friend leg put the card there', () => {
    const theirs = event('theirs', FRIEND, '2026-10-06T20:00:00Z')
    const feed = composeFeed(
      [theirs],
      [],
      [],
      { activityUris: [theirs.uri], publisherDids: [FRIEND] },
      NOW,
    )
    expect(feed[0]?.reasons).toEqual(['friends'])
  })

  it('does not put a friend’s event that is already over in the feed', () => {
    const past = event('past', FRIEND, '2026-10-01T20:00:00Z')
    expect(
      composeFeed([past], [], [], { publisherDids: [FRIEND] }, NOW),
    ).toEqual([])
    expect(
      composeFeed([past], [past.uri], [], { publisherDids: [FRIEND] }, NOW).map(
        (f) => f.reasons,
      ),
    ).toEqual([['saved']])
  })

  it('keeps the FOLLOW pill’s leg separate from this one', () => {
    const theirs = event('theirs', FRIEND, '2026-10-06T20:00:00Z')
    const feed = composeFeed([theirs], [], [], { publisherDids: [FRIEND] }, NOW)
    expect(feed[0]?.reasons).toEqual(['friends'])
    expect(feed[0]?.reasons).not.toContain('following')
  })

  it('tags an account that is both a followed venue and a friend with both', () => {
    const theirs = event('theirs', FRIEND, '2026-10-06T20:00:00Z')
    const feed = composeFeed(
      [theirs],
      [],
      [FRIEND],
      { publisherDids: [FRIEND] },
      NOW,
    )
    expect(feed[0]?.reasons).toEqual(['following', 'friends'])
  })

  it('adds nothing when the viewer follows nobody who publishes', () => {
    const other = event('other', VENUE_B, '2026-10-06T20:00:00Z')
    expect(
      composeFeed([other], [], [], { publisherDids: [FRIEND] }, NOW),
    ).toEqual([])
  })

  it('names every friend publisher as a claim candidate', () => {
    const candidates = claimCandidateDids({
      dids: [VENUE_A, FRIEND],
      uris: [],
    })
    expect(candidates).toContain(FRIEND)
  })
})

describe('savedCandidateUris', () => {
  it('fans a bookmark subject out across the ingested collections', () => {
    const uris = savedCandidateUris([
      'at://did:plc:venue/community.lexicon.calendar.event/rk1',
    ])
    expect(uris).toEqual(
      eventCollections().map((c) => `at://did:plc:venue/${c}/rk1`),
    )
  })

  it('keeps the subject rkey and did, not the bookmarked collection', () => {
    expect(
      savedCandidateUris([
        'at://did:plc:venue/events.smokesignal.calendar.event/rk1',
      ]),
    ).toEqual(
      savedCandidateUris([
        'at://did:plc:venue/community.lexicon.calendar.event/rk1',
      ]),
    )
  })

  it('drops subjects that are not record references', () => {
    expect(
      savedCandidateUris([
        'https://example.com/thing',
        'at://did:plc:venue',
        'at://did:plc:venue/only/two/three/four',
        '',
      ]),
    ).toEqual([])
  })

  it('dedupes repeated subjects', () => {
    const one = 'at://did:plc:venue/community.lexicon.calendar.event/rk1'
    expect(savedCandidateUris([one, one])).toEqual(savedCandidateUris([one]))
  })

  it('is empty for an empty bookmark list, so nothing is read', () => {
    expect(savedCandidateUris([])).toEqual([])
  })
})

describe('claimCandidateDids (VEN-1069)', () => {
  it('names every publisher the scope can put on the feed', () => {
    const scope = {
      dids: [VENUE_A],
      uris: [
        `at://${VENUE_B}/community.lexicon.calendar.event/saved1`,
        'at://did:plc:friend-venue/community.lexicon.calendar.event/going',
      ],
    }
    expect(claimCandidateDids(scope).sort()).toEqual(
      ['did:plc:friend-venue', VENUE_A, VENUE_B].sort(),
    )
  })

  it('dedupes, and drops subjects that are not record references', () => {
    expect(
      claimCandidateDids({
        dids: [VENUE_A],
        uris: [
          `at://${VENUE_A}/community.lexicon.calendar.event/e1`,
          'https://example.com/not-an-event',
        ],
      }),
    ).toEqual([VENUE_A])
  })

  it('covers every publisher composeFeed can pick, so the presence read can start before the events load', () => {
    const savedEvent = event('saved1', VENUE_B, '2026-10-05T20:00:00Z')
    const followedEvent = event('fromA', VENUE_A, '2026-10-06T20:00:00Z')
    const friendEvent = event(
      'going',
      'did:plc:friend-venue',
      '2026-10-07T20:00:00Z',
    )
    const savedUris = [savedEvent.uri]
    const followedDids = [VENUE_A]
    const friendUris = [friendEvent.uri]
    const scope = {
      dids: followedDids,
      uris: [...savedCandidateUris(savedUris), ...friendUris],
    }
    const candidates = new Set(claimCandidateDids(scope))
    const feed = composeFeed(
      [savedEvent, followedEvent, friendEvent],
      savedUris,
      followedDids,
      { activityUris: friendUris },
      Date.parse('2026-10-01T00:00:00Z'),
    )
    expect(feed).toHaveLength(3)
    for (const item of feed) {
      expect(candidates.has(item.event.did)).toBe(true)
    }
  })
})

describe('claimedForItems (VEN-1069)', () => {
  it('cuts the superset read back to the publishers actually on the feed', () => {
    const onFeed = event('e1', VENUE_A, '2026-10-05T20:00:00Z')
    const claimed = new Map<string, string | null>([
      [VENUE_A, 'Venue A'],
      [VENUE_B, 'Venue B'],
    ])
    expect(
      claimedForItems(claimed, [{ event: onFeed, reasons: ['following'] }]),
    ).toEqual(new Map([[VENUE_A, 'Venue A']]))
  })

  it('keeps a claim whose record carries no name', () => {
    const onFeed = event('e1', VENUE_A, '2026-10-05T20:00:00Z')
    expect(
      claimedForItems(new Map([[VENUE_A, null]]), [
        { event: onFeed, reasons: ['saved'] },
      ]),
    ).toEqual(new Map([[VENUE_A, null]]))
  })

  it('leaves out publishers with no claim, whatever their reasons', () => {
    const onFeed = event('e1', VENUE_A, '2026-10-05T20:00:00Z')
    expect(
      claimedForItems(new Map(), [{ event: onFeed, reasons: ['following'] }]),
    ).toEqual(new Map())
  })
})

describe('composeFeed as the Earlier page’s composition (VEN-1103)', () => {
  const savedPast = event('saved-past', VENUE_B, '2026-10-20T20:00:00Z')
  const followedPast = event('followed-past', VENUE_A, '2026-10-25T20:00:00Z')
  const strangerPast = event('stranger', VENUE_B, '2026-10-22T20:00:00Z')

  it('assigns the saved and following reasons and drops the rest', () => {
    const items = composeFeed(
      [followedPast, strangerPast, savedPast],
      [savedPast.uri],
      [VENUE_A],
    )
    expect(new Set(items.map((i) => i.event.rkey))).toEqual(
      new Set(['followed-past', 'saved-past']),
    )
    expect(
      items.find((i) => i.event.rkey === 'followed-past')?.reasons,
    ).toEqual(['following'])
    expect(items.find((i) => i.event.rkey === 'saved-past')?.reasons).toEqual([
      'saved',
    ])
  })

  it('keeps past saved and followed events with no time gate of its own', () => {
    const ancient = event('ancient', VENUE_A, '2020-01-01T20:00:00Z')
    expect(
      composeFeed([ancient], [], [VENUE_A]).map((i) => i.event.rkey),
    ).toEqual(['ancient'])
  })

  it('emits one card for a record stored under two collection variants', () => {
    const variantA = event('dup', VENUE_B, '2026-10-20T20:00:00Z')
    const variantB = {
      ...variantA,
      uri: `at://${VENUE_B}/events.smokesignal.calendar.event/dup`,
    }
    const items = composeFeed(
      [variantA, variantB],
      savedCandidateUris([variantA.uri]),
      [],
    )
    expect(items.map((i) => i.event.uri)).toEqual([variantA.uri])
  })
})

describe('keepInUpcomingFeed', () => {
  const NOW = Date.parse('2026-11-01T00:00:00Z')

  it('keeps items inside the window whatever their reasons', () => {
    const soon = event('soon', VENUE_A, '2026-11-02T00:00:00Z')
    expect(keepInUpcomingFeed({ event: soon, reasons: ['saved'] }, NOW)).toBe(
      true,
    )
    const yesterday = event('yesterday', VENUE_A, '2026-10-30T12:00:00Z')
    expect(
      keepInUpcomingFeed({ event: yesterday, reasons: ['saved'] }, NOW),
    ).toBe(true)
    const edge = event(
      'edge',
      VENUE_A,
      new Date(NOW - UPCOMING_FEED_WINDOW_MS).toISOString(),
    )
    expect(keepInUpcomingFeed({ event: edge, reasons: ['saved'] }, NOW)).toBe(
      true,
    )
  })

  it('keeps undated events, like the Upcoming section does', () => {
    const undated = event('undated', VENUE_A)
    expect(
      keepInUpcomingFeed({ event: undated, reasons: ['saved'] }, NOW),
    ).toBe(true)
  })

  it('hands older saved and followed items to the Earlier walk', () => {
    const older = event('older', VENUE_A, '2026-10-20T20:00:00Z')
    expect(keepInUpcomingFeed({ event: older, reasons: ['saved'] }, NOW)).toBe(
      false,
    )
    expect(
      keepInUpcomingFeed({ event: older, reasons: ['following'] }, NOW),
    ).toBe(false)
  })

  it('keeps a friends item however old, because that leg has no Earlier home', () => {
    const running = event('running', VENUE_A, '2026-10-20T20:00:00Z')
    expect(
      keepInUpcomingFeed({ event: running, reasons: ['friends'] }, NOW),
    ).toBe(true)
    expect(
      keepInUpcomingFeed(
        { event: running, reasons: ['saved', 'friends'] },
        NOW,
      ),
    ).toBe(true)
  })
})

describe('dedupeFeedEvents', () => {
  it('drops a later page’s copy of a record already shown', () => {
    const first = event('dup', VENUE_B, '2026-10-20T20:00:00Z')
    const again = {
      ...first,
      uri: `at://${VENUE_B}/events.smokesignal.calendar.event/dup`,
    }
    const other = event('other', VENUE_B, '2026-10-19T20:00:00Z')
    expect(
      dedupeFeedEvents([
        { event: first, reasons: ['saved'] },
        { event: again, reasons: ['saved'] },
        { event: other, reasons: ['saved'] },
      ]).map((i) => i.event.uri),
    ).toEqual([first.uri, other.uri])
  })
})

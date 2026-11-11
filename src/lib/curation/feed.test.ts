import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import type { VenueEvent } from '#/lib/events/types'
import { eventCollections } from '#/lib/events/parse'
import {
  UPCOMING_FEED_WINDOW_MS,
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  dedupeFeedEvents,
  feedEmptyHint,
  feedScopeNote,
  keepInUpcomingFeed,
  savedCandidateUris,
  visibleTopics,
} from './feed'

describe('visibleTopics', () => {
  const tags = ['jazz', 'noise', 'music', 'opera']

  it('shows the first page', () => {
    expect(visibleTopics(tags, 2, [])).toEqual(['jazz', 'noise'])
  })

  it('keeps active tags from beyond the page reachable', () => {
    expect(visibleTopics(tags, 2, ['Opera', 'music'])).toEqual([
      'jazz',
      'noise',
      'music',
      'opera',
    ])
  })

  it('does not repeat an active tag already on the page', () => {
    expect(visibleTopics(tags, 2, ['noise'])).toEqual(['jazz', 'noise'])
  })

  it('adds nothing for an active tag the feed does not carry', () => {
    expect(visibleTopics(tags, 2, ['polka'])).toEqual(['jazz', 'noise'])
  })
})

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
    // Reached when the event came in under one collection variant and the
    // friend's activity entry names another — the store can hold the same
    // record as both, so a followed venue's leg can supply the event while
    // the log supplies the other uri. Uri equality would show it with the
    // friends reason missing.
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
    // savedCandidateUris fans a bookmark across every ingested collection on
    // purpose, so the candidates come back as two events for one record —
    // and every reason here matches collection-blind, so both would qualify.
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
    // A friend's "interested" on a show three days gone would land a card in
    // the viewer's feed that they neither picked nor can act on. Saved and
    // followed are the viewer's own choices and still reach "Earlier"; this
    // leg is algorithmic, so it stops at events that haven't finished.
    const now = Date.parse('2026-10-10T00:00:00Z')
    const past = event('past', VENUE_B, '2026-10-05T20:00:00Z')
    expect(
      composeFeed([past], [], [], { activityUris: [past.uri] }, now),
    ).toEqual([])
    // Still there when the viewer saved it themselves.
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
    // Started yesterday, runs through next week — still on.
    const running: VenueEvent = {
      ...event('running', VENUE_B, '2026-10-09T20:00:00Z'),
      endsAt: '2026-10-17T20:00:00Z',
    }
    // No date at all has no claim to being over.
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
      // Start order, so the one already running leads; undated sinks last.
    ).toEqual(['running', 'soon', 'undated'])
  })

  it('keeps a friend’s show that started tonight and carries no end', () => {
    // The common record shape: a start and no endsAt at all. Judging it on
    // the start alone dropped an 8pm show out of the feed at 8:01, while it
    // was happening — so a no-end event gets the day the rest of the UI
    // buckets by.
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
    // Two days on it is over, and out.
    const later = Date.parse('2026-10-12T20:00:00Z')
    expect(
      composeFeed([started], [], [], { activityUris: [started.uri] }, later),
    ).toEqual([])
  })

  it('drops a friend’s show once its own endsAt has passed', () => {
    // A well-formed end is the authority: the no-end grace must not extend a
    // 19:00–22:00 show to the following evening.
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
    // Next morning — hours after the record says it ended, and well inside
    // the 24h a no-end event would have got.
    const after = Date.parse('2026-10-11T09:00:00Z')
    expect(
      composeFeed([show], [], [], { activityUris: [show.uri] }, after),
    ).toEqual([])
  })

  it('keeps an all-day event on its own day', () => {
    // Date-only is how an all-day event is written, and both halves parse to
    // the same midnight — so trusting that end would finish the event before
    // its day began.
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
    // Still on at 17:00 Pacific, which is already past UTC midnight — the
    // date names a day, and the server has no viewer zone to resolve it in.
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
    // Gone once the day is over everywhere.
    const wellAfter = Date.parse('2026-10-12T15:00:00Z')
    expect(
      composeFeed([allDay], [], [], { activityUris: [allDay.uri] }, wellAfter),
    ).toEqual([])
  })

  it('keeps a multi-day all-day run through its own last day', () => {
    // A date-only end is the same ambiguity as a date-only start, and it
    // reaches here through a different branch: 'ends 2026-10-12' is Oct 12
    // 00:00Z by arithmetic, which is still the 11th in California.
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
    // Date.parse resolves a zoneless datetime against the server's clock, so
    // it is no more pinned than a bare date is.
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
    // A zoned one is pinned, so it gets no allowance and ends when it says —
    // in either case of the Zulu marker, both of which RFC 3339 allows.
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
    // endsAt written before startsAt — a real malformed shape. The later of
    // the two wins, so an upcoming show is not dropped by it.
    const broken: VenueEvent = {
      ...event('broken', VENUE_B, '2026-10-20T20:00:00Z'),
      endsAt: '2019-01-01T00:00:00Z',
    }
    expect(
      composeFeed([broken], [], [], { activityUris: [broken.uri] }, now).map(
        (f) => f.event.rkey,
      ),
    ).toEqual(['broken'])
    // ...but an end in the past with no usable start is the only date there
    // is, so it does not read as upcoming forever.
    const endedOnly: VenueEvent = {
      ...event('ended', VENUE_B),
      endsAt: '2019-01-01T00:00:00Z',
    }
    expect(
      composeFeed([endedOnly], [], [], { activityUris: [endedOnly.uri] }, now),
    ).toEqual([])
  })

  it('allows for a zoneless end on a record with no start', () => {
    // The undated branch had no allowance of its own, so a date-only end was
    // judged at its UTC midnight — finishing an event that still had hours
    // to run in a western zone.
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
    // 20:00+02:00 is 18:00Z — lexicographically it sorts after 19:00Z,
    // chronologically it comes first.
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
    // Bookmark written when the smokesignal variant of the record was the
    // one the store had ingested.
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
  // A person the viewer follows on Bluesky, publishing their own events.
  const FRIEND = 'did:plc:friend'
  const NOW = Date.parse('2026-10-05T12:00:00Z')

  it('includes an event published by someone the viewer follows', () => {
    // Nobody has RSVPed to this yet, and no followed venue put it on.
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
    // A record's did is its publisher, so this leg needs none of the
    // (did, rkey) matching the uri-keyed legs do.
    const stored = eventCollections().map((collection, i) => ({
      ...event(`e${i}`, FRIEND, '2026-10-06T20:00:00Z'),
      uri: `at://${FRIEND}/${collection}/e${i}`,
    }))
    const feed = composeFeed(stored, [], [], { publisherDids: [FRIEND] }, NOW)
    expect(feed).toHaveLength(stored.length)
    for (const item of feed) expect(item.reasons).toEqual(['friends'])
  })

  it('carries one badge whichever friend leg put the card there', () => {
    // Both legs are "someone you follow", and the card says so once.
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
    // Following someone on Bluesky is not a request for their back catalogue,
    // so a gig they played last week has no business under "Earlier".
    const past = event('past', FRIEND, '2026-10-01T20:00:00Z')
    expect(
      composeFeed([past], [], [], { publisherDids: [FRIEND] }, NOW),
    ).toEqual([])
    // Still there when the viewer saved it themselves — that leg they chose.
    expect(
      composeFeed([past], [past.uri], [], { publisherDids: [FRIEND] }, NOW).map(
        (f) => f.reasons,
      ),
    ).toEqual([['saved']])
  })

  it('keeps the FOLLOW pill’s leg separate from this one', () => {
    // `following` drives a pill that writes to the viewer's own follow
    // collection, so an account followed only on Bluesky must not carry it.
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
    // The tick's read is built from the scope rather than the composed feed
    // (claimCandidateDids), so a leg missing from it loses its ticks silently.
    const candidates = claimCandidateDids({
      dids: [VENUE_A, FRIEND],
      uris: [],
    })
    expect(candidates).toContain(FRIEND)
  })
})

describe('feedScopeNote (VEN-1017)', () => {
  it('says nothing about a healthy feed', () => {
    expect(feedScopeNote(t, false)).toBeNull()
  })

  it('owns up to the missing friend leg rather than claiming it', () => {
    // A friend walk failed. The feed still has the viewer's own two legs, so it
    // renders — but it must not go on describing a leg it dropped, and on a
    // phone this line is the only place that can say so.
    const note = feedScopeNote(t, true)
    expect(note).toContain('couldn’t be loaded')
    expect(note).toContain('friends')
  })

  it('does not inventory what survived, which the cards can contradict', () => {
    // The two friend legs fail independently (VEN-1086): a getRelationships
    // failure costs the events friends are going to while leaving the ones they
    // are putting on, badged "Friends".
    expect(feedScopeNote(t, true)).not.toContain('venues you follow')
  })

  it('does not promise friends’ events in the empty state it just retracted', () => {
    // The two lines render inches apart, and below lg they are the whole
    // page: "friend activity couldn't be loaded" over "friends' events show
    // up here too" retracts itself.
    expect(feedEmptyHint(t, false)).toContain('Bluesky friends')
    expect(feedEmptyHint(t, true)).toBe('')
  })

  it('names both friend legs in the empty state (VEN-1086)', () => {
    // Or a viewer who follows a band but no venues reads "nothing here" as
    // "nothing to come".
    const hint = feedEmptyHint(t, false)
    expect(hint).toContain('going to')
    expect(hint).toContain('putting on')
  })
})

describe('savedCandidateUris', () => {
  it('fans a bookmark subject out across the ingested collections', () => {
    const uris = savedCandidateUris([
      'at://did:plc:venue/community.lexicon.calendar.event/rk1',
    ])
    // The collection is not recoverable from a (did, rkey) bookmark, so every
    // collection the app ingests gets a candidate — composeFeed then matches
    // whichever one the store actually holds.
    expect(uris).toEqual(
      eventCollections().map((c) => `at://did:plc:venue/${c}/rk1`),
    )
  })

  it('keeps the subject rkey and did, not the bookmarked collection', () => {
    // A bookmark written against another collection variant of the same
    // record still addresses the same event.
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
    // The whole point of the helper: the verified-tick read used to wait for
    // the composed feed to know whose claims to look up, and this derives the
    // same publishers from the scope alone. If composeFeed can ever pick an
    // event whose publisher is not named here, its card loses the tick.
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
    // All three legs must actually be exercised for the coverage claim to
    // mean anything.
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
    // A url or a description alone is a valid claim; `null` is what tells
    // venueLine "no line of its own, so no tick" — dropping the entry would
    // instead say "never claimed".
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
  // fetchForYouEarlier calls composeFeed with no friend scope: these pin the
  // properties the Earlier walk leans on, so a change to composeFeed that
  // breaks them is caught here rather than below the fold.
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
    // The `unfinished` gate guards the friend legs only — a past event the
    // viewer chose belongs in their history, however old.
    const ancient = event('ancient', VENUE_A, '2020-01-01T20:00:00Z')
    expect(
      composeFeed([ancient], [], [VENUE_A]).map((i) => i.event.rkey),
    ).toEqual(['ancient'])
  })

  it('emits one card for a record stored under two collection variants', () => {
    // savedCandidateUris fans a bookmark across collections on purpose, so the
    // page's candidates can hold the same (did, rkey) twice.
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
    // Started inside the window still counts — viewer-local "today" must never
    // be cut short — and the boundary itself is in: a floor, not an open
    // interval.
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
    // composeFeed's own `unfinished` gate is what bounds these; the window must
    // not drop a show a friend is at that is still running.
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

import { describe, expect, it } from 'vitest'
import type { VenueEvent } from '#/lib/events/types'
import { eventCollections } from '#/lib/events/parse'
import { composeFeed, savedCandidateUris } from './feed'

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
    const feed = composeFeed([both], [both.uri], [VENUE_A])
    expect(feed[0]?.reasons).toEqual(['saved', 'following'])
  })

  it('sorts by start time with saved winning ties', () => {
    const t = '2026-10-05T20:00:00Z'
    const fromVenue = event('venue', VENUE_A, t)
    const saved = event('saved', VENUE_B, t)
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

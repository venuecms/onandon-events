import { describe, expect, it } from 'vitest'
import { eventCollections } from '../events/parse.ts'
import type { VenueEvent } from '../events/types.ts'
import { composeSaved } from './saved.ts'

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

describe('composeSaved', () => {
  it('keeps only the events the viewer saved', () => {
    const mine = event('mine', VENUE_A, '2026-10-05T20:00:00Z')
    const theirs = event('theirs', VENUE_B, '2026-10-04T20:00:00Z')
    const { items } = composeSaved([theirs, mine], [mine.uri])
    expect(items.map((e) => e.rkey)).toEqual(['mine'])
  })

  it('matches a bookmark by did and rkey across collection variants', () => {
    // The collection a bookmark was written against is not the collection the
    // store ingested the record under; (did, rkey) is the identity the app
    // addresses events by everywhere else.
    const stored = event('abc', VENUE_A, '2026-10-05T20:00:00Z')
    const savedUri = `at://${VENUE_A}/events.smokesignal.calendar.event/abc`
    expect(composeSaved([stored], [savedUri]).items.map((e) => e.rkey)).toEqual(
      ['abc'],
    )
  })

  it('shows one card when both collection variants are in the store', () => {
    // savedCandidateUris fans a bookmark out over every ingested collection,
    // so a record present under two of them comes back twice — same event,
    // two store URIs, which dedupeByUri cannot see.
    const one = event('abc', VENUE_A, '2026-10-05T20:00:00Z')
    const two = {
      ...one,
      uri: `at://${VENUE_A}/events.smokesignal.calendar.event/abc`,
    }
    const { items, unavailable } = composeSaved([one, two], [one.uri])
    expect(items.map((e) => e.uri)).toEqual([one.uri])
    expect(unavailable).toBe(0)
  })

  it('sorts soonest first, by parsed instant rather than raw string', () => {
    // 20:00+02:00 is 18:00Z — lexically after 19:00Z, chronologically before.
    const offset = event('offset', VENUE_A, '2026-10-05T20:00:00+02:00')
    const zulu = event('zulu', VENUE_A, '2026-10-05T19:00:00Z')
    const { items } = composeSaved([zulu, offset], [zulu.uri, offset.uri])
    expect(items.map((e) => e.rkey)).toEqual(['offset', 'zulu'])
  })

  it('sinks undated events to the end, like every other event list', () => {
    const dated = event('dated', VENUE_A, '2026-10-05T20:00:00Z')
    const undated = event('undated', VENUE_A)
    const unparseable = event('junk', VENUE_A, 'next tuesday')
    const { items } = composeSaved(
      [undated, unparseable, dated],
      [undated.uri, unparseable.uri, dated.uri],
    )
    expect(items[0]?.rkey).toBe('dated')
    expect(items).toHaveLength(3)
  })

  it('keeps events that already happened, so a saved list stays complete', () => {
    // whenSections files these under "Earlier"; dropping them here would make
    // the page disagree with the word "saved".
    const past = event('past', VENUE_A, '2020-01-01T20:00:00Z')
    const soon = event('soon', VENUE_A, '2026-10-05T20:00:00Z')
    const { items } = composeSaved([soon, past], [past.uri, soon.uri])
    expect(items.map((e) => e.rkey)).toEqual(['past', 'soon'])
  })

  it('counts the bookmarks the store could not resolve', () => {
    // Saved events age out of the store's retention horizon, and the page has
    // to say so rather than quietly listing fewer events than the viewer saved.
    const stored = event('here', VENUE_A, '2026-10-05T20:00:00Z')
    const gone = `at://${VENUE_B}/community.lexicon.calendar.event/gone`
    const { items, unavailable } = composeSaved([stored], [stored.uri, gone])
    expect(items.map((e) => e.rkey)).toEqual(['here'])
    expect(unavailable).toBe(1)
  })

  it('counts a bookmark once however many times it was written', () => {
    // Concurrent saves from two devices each write a record; the page must
    // not report one missing event per duplicate.
    const gone = `at://${VENUE_B}/community.lexicon.calendar.event/gone`
    expect(composeSaved([], [gone, gone]).unavailable).toBe(1)
  })

  it('ignores bookmark subjects that are not record references', () => {
    const { items, unavailable } = composeSaved(
      [],
      ['https://example.com/a-link', 'at://did:plc:venue', ''],
    )
    expect(items).toEqual([])
    expect(unavailable).toBe(0)
  })

  it('does not report another client’s bookmarks as missing events', () => {
    // community.lexicon.bookmarks.bookmark is a shared community collection:
    // a viewer who bookmarks Bluesky posts elsewhere has those records in the
    // very collection this walks. They refer to no event, so counting them
    // would tell a viewer with three saved events and forty bookmarked posts
    // that forty saved events are no longer available.
    const { unavailable } = composeSaved(
      [],
      [
        'at://did:plc:someone/app.bsky.feed.post/abc',
        'at://did:plc:someone/app.bsky.actor.profile/self',
      ],
    )
    expect(unavailable).toBe(0)
  })

  it('still reports an event bookmark that resolved to nothing', () => {
    // The case the count is for, and the one the check above must not swallow:
    // a bookmark of a real event — including one written against another
    // ingested collection variant — that the store no longer holds.
    const { unavailable } = composeSaved(
      [],
      [
        ...eventCollections().map(
          (c) => `at://${VENUE_B}/${c}/aged-out-${c.length}`,
        ),
      ],
    )
    expect(unavailable).toBe(eventCollections().length)
  })

  it('never reports a negative shortfall when a foreign bookmark resolves', () => {
    // Matching is collection-blind and the count is not, so the two sets are
    // different sizes on purpose. An event matched through a subject the count
    // ignores must not drive the difference below zero.
    const stored = event('abc', VENUE_A, '2026-10-05T20:00:00Z')
    const { items, unavailable } = composeSaved(
      [stored],
      [`at://${VENUE_A}/com.example.someones.bookmarkable/abc`],
    )
    expect(items.map((e) => e.rkey)).toEqual(['abc'])
    expect(unavailable).toBe(0)
  })

  it('is empty, and says nothing is missing, for a viewer with no bookmarks', () => {
    expect(composeSaved([event('e', VENUE_A)], [])).toEqual({
      items: [],
      unavailable: 0,
    })
  })
})

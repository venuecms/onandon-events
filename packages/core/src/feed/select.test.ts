import { describe, expect, it } from 'vitest'
import { FEED_ITEM_CAP, feedCacheControl, selectFeedEvents } from './select.ts'
import type { CardEvent } from '../events/types.ts'

const NOW = Date.parse('2026-07-10T12:00:00.000Z')

function makeEvent(overrides: Partial<CardEvent> = {}): CardEvent {
  const did = overrides.did ?? 'did:plc:venue'
  const rkey = overrides.rkey ?? 'rkey1'
  return {
    uri: `at://${did}/community.lexicon.calendar.event/${rkey}`,
    did,
    rkey,
    name: `Event ${rkey}`,
    createdAt: '2026-07-01T10:00:00.000Z',
    startsAt: '2026-07-12T20:00:00Z',
    locations: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

describe('selectFeedEvents', () => {
  it('takes the events the viewer saved', () => {
    const event = makeEvent()
    expect(selectFeedEvents([event], [event.uri], [], NOW)).toEqual([event])
  })

  it('takes the events a followed venue published', () => {
    const event = makeEvent()
    expect(selectFeedEvents([event], [], [event.did], NOW)).toEqual([event])
  })

  it('leaves out an event the viewer has no connection to', () => {
    expect(selectFeedEvents([makeEvent()], [], ['did:plc:other'], NOW)).toEqual(
      [],
    )
  })

  it('counts a bookmark saved under another collection variant', () => {
    // savedCandidateUris fans a bookmark out across every ingested
    // collection, so the store can answer with a uri the bookmark does not
    // name — composeFeed matches by (did, rkey), and this is the feed's half
    // of that promise.
    const event = makeEvent()
    const saved = 'at://did:plc:venue/events.smokesignal.calendar.event/rkey1'
    expect(selectFeedEvents([event], [saved], [], NOW)).toEqual([event])
  })

  it('prints one item for an event that is both saved and published by a followed venue', () => {
    const event = makeEvent()
    const variant = makeEvent({
      uri: 'at://did:plc:venue/events.smokesignal.calendar.event/rkey1',
    })
    const items = selectFeedEvents(
      [event, variant],
      [event.uri],
      [event.did],
      NOW,
    )
    expect(items).toHaveLength(1)
  })

  it('orders soonest first', () => {
    const soon = makeEvent({ rkey: 'soon', startsAt: '2026-07-11T20:00:00Z' })
    const later = makeEvent({ rkey: 'later', startsAt: '2026-07-20T20:00:00Z' })
    const items = selectFeedEvents(
      [later, soon],
      [later.uri, soon.uri],
      [],
      NOW,
    )
    expect(items.map((e) => e.rkey)).toEqual(['soon', 'later'])
  })

  it('drops events that are over', () => {
    // A feed of shows that already happened is not news, and an ascending
    // cut of the whole feed would spend every item on a viewer's history.
    const past = makeEvent({ rkey: 'past', startsAt: '2026-07-01T20:00:00Z' })
    const upcoming = makeEvent({ rkey: 'next' })
    const items = selectFeedEvents(
      [past, upcoming],
      [past.uri, upcoming.uri],
      [],
      NOW,
    )
    expect(items.map((e) => e.rkey)).toEqual(['next'])
  })

  it('keeps an event earlier today, which is not over yet', () => {
    const earlier = makeEvent({
      rkey: 'tonight',
      startsAt: '2026-07-10T09:00:00Z',
    })
    expect(
      selectFeedEvents([earlier], [earlier.uri], [], NOW).map((e) => e.rkey),
    ).toEqual(['tonight'])
  })

  it('keeps a multi-day event that is still running', () => {
    // The reason this asks `unfinished` rather than the pages' day bucketing,
    // which reads the start alone: an exhibition that opened in June and runs
    // to the end of July is on today, and must not drop out of a
    // subscription on its second day.
    const exhibition = makeEvent({
      rkey: 'exhibition',
      startsAt: '2026-06-01T10:00:00Z',
      endsAt: '2026-07-31T18:00:00Z',
    })
    expect(
      selectFeedEvents([exhibition], [exhibition.uri], [], NOW).map(
        (e) => e.rkey,
      ),
    ).toEqual(['exhibition'])
  })

  it('drops a multi-day event once it has closed', () => {
    const closed = makeEvent({
      rkey: 'closed',
      startsAt: '2026-06-01T10:00:00Z',
      endsAt: '2026-06-30T18:00:00Z',
    })
    expect(selectFeedEvents([closed], [closed.uri], [], NOW)).toEqual([])
  })

  it('keeps an undated event, which nothing says is over', () => {
    const undated = makeEvent({ rkey: 'tbc', startsAt: undefined })
    expect(
      selectFeedEvents([undated], [undated.uri], [], NOW).map((e) => e.rkey),
    ).toEqual(['tbc'])
  })

  it('caps the feed, keeping the soonest events', () => {
    const events = Array.from({ length: 6 }, (_, i) =>
      makeEvent({
        rkey: `e${i}`,
        startsAt: `2026-07-${String(11 + i).padStart(2, '0')}T20:00:00Z`,
      }),
    )
    const items = selectFeedEvents(
      [...events].reverse(),
      events.map((e) => e.uri),
      [],
      NOW,
      3,
    )
    expect(items.map((e) => e.rkey)).toEqual(['e0', 'e1', 'e2'])
  })

  it('is the number the route reads per venue from a short follow list', () => {
    // One number for both, so a viewer who follows a single venue can still
    // fill the feed from it (see venueEventLimit, which only reads less
    // deeply once the list is long enough for the product to matter).
    expect(FEED_ITEM_CAP).toBe(50)
  })
})

describe('feedCacheControl', () => {
  it('lets the CDN and the reader keep a feed with events in it', () => {
    expect(feedCacheControl(12, 12)).toBe('public, max-age=300, s-maxage=300')
  })

  it('caches an honestly empty feed', () => {
    // Nothing saved: there is no cold store to be wrong about — a followed
    // venue with nothing coming up is a steady state, and the route does not
    // count it here — and this is the cheapest answer to give repeatedly.
    expect(feedCacheControl(0, 0)).toBe('public, max-age=300, s-maxage=300')
  })

  it('caches a feed a followed venue filled, whatever the bookmarks did', () => {
    // The suspicion is about the store, and a store that just answered with
    // a venue's listings is plainly not cold.
    expect(feedCacheControl(12, 30)).toBe('public, max-age=300, s-maxage=300')
  })

  it('refuses to pin a feed whose records resolved to nothing', () => {
    // The cold-store case: the viewer has bookmarks, the store has not warmed
    // up, and a cached empty feed would outlive the reason it was empty.
    expect(feedCacheControl(12, 0)).toBe('no-store')
  })
})

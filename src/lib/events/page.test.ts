import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  UNDATED_SCORE,
  clampLimit,
  compareEventsForFeed,
  decodeCursor,
  dedupeByUri,
  encodeCursor,
  cursorOfFeedKey,
  feedCursorOf,
  feedScore,
  feedScoreToT,
  paginateEvents,
  sliceFeedKeys,
} from './page'
import { startInstantMs } from './parse'
import type { FeedCursor, FeedKey } from './page'
import type { VenueEvent } from './types'

const NOW = Date.parse('2026-10-03T12:00:00.000Z')

function makeEvent(rkey: string, startsAt?: string): VenueEvent {
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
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

function sorted(events: VenueEvent[]): VenueEvent[] {
  return [...events].sort((a, b) => compareEventsForFeed(a, b, NOW))
}

const past1 = makeEvent('past1', '2026-09-20T20:00:00.000Z')
const past2 = makeEvent('past2', '2026-10-01T20:00:00.000Z')
const today = makeEvent('today', '2026-10-03T20:00:00.000Z')
const nextWeek = makeEvent('nextweek', '2026-10-09T20:00:00.000Z')
const later = makeEvent('later', '2026-11-01T20:00:00.000Z')
const undated = makeEvent('undated')

describe('compareEventsForFeed', () => {
  it('sorts upcoming ascending first, then past ascending', () => {
    const order = sorted([past2, later, undated, today, past1, nextWeek]).map(
      (e) => e.rkey,
    )
    // Same semantics as the old sortByStart: upcoming (incl. undated at the
    // end, via Infinity) before past, both ascending by start.
    expect(order).toEqual([
      'today',
      'nextweek',
      'later',
      'undated',
      'past1',
      'past2',
    ])
  })

  it('breaks start-time ties by uri so the order is total', () => {
    const a = makeEvent('aaa', '2026-10-05T20:00:00.000Z')
    const b = makeEvent('bbb', '2026-10-05T20:00:00.000Z')
    expect(sorted([b, a]).map((e) => e.rkey)).toEqual(['aaa', 'bbb'])
    expect(compareEventsForFeed(a, a, NOW)).toBe(0)
  })
})

describe('cursor codec', () => {
  it('round-trips dated, undated, and pipe-containing uris', () => {
    for (const e of [today, past1, undated]) {
      const t = Date.parse(e.startsAt ?? '') || Number.POSITIVE_INFINITY
      const cursor: FeedCursor = {
        nowMs: NOW,
        // The bucket a decoded cursor reports always follows from its own
        // timestamp, so that is what the round trip has to produce.
        bucket: t >= NOW ? 0 : 1,
        t,
        uri: e.uri,
      }
      expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor)
    }
    const weird = { nowMs: NOW, bucket: 1 as const, t: 123, uri: 'at://x/a|b' }
    expect(decodeCursor(encodeCursor(weird))).toEqual(weird)
  })

  it('derives the bucket from the timestamp instead of trusting the wire', () => {
    // Cursors come back from the client. A hand-edited one claiming the
    // upcoming bucket for a past timestamp would otherwise make the store's
    // keyset walk start its upcoming range at that score and serve past
    // events as upcoming.
    const past = Date.parse('2026-09-20T20:00:00.000Z')
    expect(decodeCursor(`v1|${NOW}|0|${past}|at://x`)?.bucket).toBe(1)
    const future = Date.parse('2026-11-01T20:00:00.000Z')
    expect(decodeCursor(`v1|${NOW}|1|${future}|at://x`)?.bucket).toBe(0)
    // An undated cursor is always upcoming, whatever the wire says.
    expect(decodeCursor(`v1|${NOW}|1|inf|at://x`)?.bucket).toBe(0)
    // Still rejected outright if the field itself is garbage, so the format
    // stays strict rather than merely advisory.
    expect(decodeCursor(`v1|${NOW}|2|${past}|at://x`)).toBeNull()
  })

  it('rejects malformed cursors instead of throwing', () => {
    expect(decodeCursor(undefined)).toBeNull()
    expect(decodeCursor('')).toBeNull()
    expect(decodeCursor(`v2|${NOW}|0|123|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|9|123|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|0|notanumber|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|0|123|`)).toBeNull()
    expect(decodeCursor('v1|notaclock|0|123|at://x')).toBeNull()
    // The pre-clock cursor format degrades to the first page.
    expect(decodeCursor('v1|0|123|at://x')).toBeNull()
    expect(decodeCursor('garbage')).toBeNull()
  })
})

describe('clampLimit', () => {
  it('defaults and clamps', () => {
    expect(clampLimit(undefined, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(
      DEFAULT_PAGE_SIZE,
    )
    expect(clampLimit(0, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(
      DEFAULT_PAGE_SIZE,
    )
    expect(clampLimit(Number.NaN, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(
      DEFAULT_PAGE_SIZE,
    )
    expect(clampLimit(3, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(3)
    expect(clampLimit(10_000, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(
      MAX_PAGE_SIZE,
    )
    expect(clampLimit(2.9, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)).toBe(2)
  })
})

describe('paginateEvents', () => {
  const all = sorted([past1, past2, today, nextWeek, later, undated])

  it('walks the whole feed in order across pages', () => {
    const first = paginateEvents(all, { limit: 2 }, NOW)
    expect(first.events.map((e) => e.rkey)).toEqual(['today', 'nextweek'])
    expect(first.nextCursor).not.toBeNull()

    const second = paginateEvents(
      all,
      { cursor: first.nextCursor, limit: 2 },
      NOW,
    )
    expect(second.events.map((e) => e.rkey)).toEqual(['later', 'undated'])

    const third = paginateEvents(
      all,
      { cursor: second.nextCursor, limit: 2 },
      NOW,
    )
    expect(third.events.map((e) => e.rkey)).toEqual(['past1', 'past2'])
    expect(third.nextCursor).toBeNull()
  })

  it('stays stable when events are inserted or evicted before the cursor', () => {
    const first = paginateEvents(all, { limit: 2 }, NOW)
    // A new event lands before the cursor and one already-seen event leaves.
    const shifted = sorted([
      makeEvent('breaking', '2026-10-03T13:00:00.000Z'),
      nextWeek,
      later,
      undated,
      past1,
      past2,
    ])
    const second = paginateEvents(
      shifted,
      { cursor: first.nextCursor, limit: 2 },
      NOW,
    )
    // No skips: the next page still starts right after the last-seen key.
    expect(second.events.map((e) => e.rkey)).toEqual(['later', 'undated'])
  })

  it('resumes even when the cursor event itself was deleted', () => {
    const first = paginateEvents(all, { limit: 2 }, NOW)
    const without = all.filter((e) => e.rkey !== 'nextweek')
    const second = paginateEvents(
      without,
      { cursor: first.nextCursor, limit: 2 },
      NOW,
    )
    expect(second.events.map((e) => e.rkey)).toEqual(['later', 'undated'])
  })

  it('treats a malformed cursor as the first page', () => {
    const page = paginateEvents(all, { cursor: 'garbage', limit: 3 }, NOW)
    expect(page.events.map((e) => e.rkey)).toEqual([
      'today',
      'nextweek',
      'later',
    ])
  })

  it('returns an empty terminal page past the end', () => {
    const lastKey = paginateEvents(all, { limit: all.length }, NOW)
    expect(lastKey.nextCursor).toBeNull()
    const past = paginateEvents(
      all,
      {
        cursor: encodeCursor({
          nowMs: NOW,
          bucket: 1,
          t: Date.parse('2026-10-01T20:00:00.000Z'),
          uri: past2.uri,
        }),
        limit: 2,
      },
      NOW,
    )
    expect(past.events).toEqual([])
    expect(past.nextCursor).toBeNull()
  })

  it('pins the serving clock into the cursor for the whole session', () => {
    const first = paginateEvents(all, { limit: 2 }, NOW)
    expect(decodeCursor(first.nextCursor)?.nowMs).toBe(NOW)
    // A later page served under the cursor's frozen clock (as fetchEvents
    // does) keeps the same order even though wall time moved past an event's
    // start: no duplicates, no skips.
    const laterWallClock = NOW + 60 * 60 * 1000
    const frozen = decodeCursor(first.nextCursor)?.nowMs ?? laterWallClock
    const second = paginateEvents(
      [...all].sort((a, b) => compareEventsForFeed(a, b, frozen)),
      { cursor: first.nextCursor, limit: 2 },
      frozen,
    )
    expect(second.events.map((e) => e.rkey)).toEqual(['later', 'undated'])
  })
})

describe('dedupeByUri', () => {
  it('drops repeat uris, keeping the first occurrence', () => {
    const dup = { ...today, name: 'Renamed' }
    expect(dedupeByUri([today, dup, past1]).map((e) => e.name)).toEqual([
      'Event today',
      'Event past1',
    ])
  })
})

describe('feedScore', () => {
  it('is the start instant for dated events', () => {
    expect(feedScore('2026-10-03T20:00:00.000Z')).toBe(
      Date.parse('2026-10-03T20:00:00.000Z'),
    )
  })

  it('maps undated and unparseable starts onto the sentinel', () => {
    // startInstantMs gives these +Infinity, which no sorted-set score can
    // hold — the sentinel is what survives the round trip.
    expect(startInstantMs(undefined)).toBe(Number.POSITIVE_INFINITY)
    expect(feedScore(undefined)).toBe(UNDATED_SCORE)
    expect(feedScore('not a date')).toBe(UNDATED_SCORE)
  })

  it('round-trips back to the sort domain', () => {
    expect(feedScoreToT(feedScore(undefined))).toBe(Number.POSITIVE_INFINITY)
    expect(feedScoreToT(feedScore('2026-10-03T20:00:00.000Z'))).toBe(
      Date.parse('2026-10-03T20:00:00.000Z'),
    )
    // Any score at or beyond the sentinel reads as undated, so a value
    // written by an older build cannot sort as a far-future date.
    expect(feedScoreToT(UNDATED_SCORE + 1000)).toBe(Number.POSITIVE_INFINITY)
  })

  it('sorts the sentinel after every real event time', () => {
    // The last instant a JavaScript Date can represent still has to land
    // before the sentinel, or an extreme event would displace undated ones.
    expect(feedScore('+275760-09-13T00:00:00.000Z')).toBeLessThan(UNDATED_SCORE)
  })
})

describe('sliceFeedKeys', () => {
  const all = [past1, past2, today, nextWeek, later, undated]
  const keys: FeedKey[] = all.map((e) => ({
    t: startInstantMs(e.startsAt),
    uri: e.uri,
  }))

  function rkeys(window: FeedKey[]): string[] {
    return window.map((k) => k.uri.split('/').pop() ?? '')
  }

  it('orders candidates exactly like the event comparator', () => {
    const window = sliceFeedKeys(keys, { limit: 10 }, NOW).keys
    expect(rkeys(window)).toEqual(sorted(all).map((e) => e.rkey))
  })

  it('walks the whole feed one page at a time without gaps or repeats', () => {
    const seen: string[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 10; guard++) {
      const page = sliceFeedKeys(keys, { cursor, limit: 2 }, NOW)
      seen.push(...rkeys(page.keys))
      if (!page.hasMore) break
      // The caller builds the next cursor from the last sort key of the
      // window — never from a hydrated event, so a vanished payload cannot
      // strand the walk.
      const last = page.keys.at(-1)
      cursor = last ? cursorOfFeedKey(last, NOW) : null
    }
    expect(seen).toEqual(sorted(all).map((e) => e.rkey))
  })

  it('reports hasMore only while candidates remain beyond the window', () => {
    expect(sliceFeedKeys(keys, { limit: 5 }, NOW).hasMore).toBe(true)
    expect(sliceFeedKeys(keys, { limit: 6 }, NOW).hasMore).toBe(false)
    expect(sliceFeedKeys(keys, { limit: 60 }, NOW).hasMore).toBe(false)
  })

  it('resumes after an undated cursor with nothing left', () => {
    const cursor = feedCursorOf(undated, NOW)
    // Undated sorts last in the upcoming bucket, so the past bucket still
    // follows it.
    const page = sliceFeedKeys(keys, { cursor, limit: 10 }, NOW)
    expect(rkeys(page.keys)).toEqual(['past1', 'past2'])
  })

  it('returns an empty page when the cursor is past every candidate', () => {
    const cursor = feedCursorOf(past2, NOW)
    expect(sliceFeedKeys(keys, { cursor, limit: 10 }, NOW)).toEqual({
      keys: [],
      hasMore: false,
    })
  })

  it('breaks equal start times by uri, like the keyset cursor', () => {
    const tie = Date.parse('2026-10-20T20:00:00.000Z')
    const tied: FeedKey[] = [
      { t: tie, uri: 'at://did:plc:test/c/bbb' },
      { t: tie, uri: 'at://did:plc:test/c/aaa' },
      { t: tie, uri: 'at://did:plc:test/c/ccc' },
    ]
    expect(
      sliceFeedKeys(tied, { limit: 10 }, NOW).keys.map((k) => k.uri),
    ).toEqual([
      'at://did:plc:test/c/aaa',
      'at://did:plc:test/c/bbb',
      'at://did:plc:test/c/ccc',
    ])
  })

  it('agrees with paginateEvents on the same candidate set', () => {
    const feedOrder = sorted(all)
    for (const cursor of [
      null,
      feedCursorOf(today, NOW),
      feedCursorOf(later, NOW),
      feedCursorOf(undated, NOW),
    ]) {
      const viaEvents = paginateEvents(feedOrder, { cursor, limit: 2 }, NOW)
      const viaKeys = sliceFeedKeys(keys, { cursor, limit: 2 }, NOW)
      expect(viaKeys.keys.map((k) => k.uri)).toEqual(
        viaEvents.events.map((e) => e.uri),
      )
      expect(viaKeys.hasMore).toBe(viaEvents.nextCursor !== null)
      // The two cursor builders agree, so a page served off the index can be
      // resumed by one served off the scan and vice versa.
      const lastKey = viaKeys.keys.at(-1)
      const lastEvent = viaEvents.events.at(-1)
      if (lastKey && lastEvent) {
        expect(cursorOfFeedKey(lastKey, NOW)).toBe(feedCursorOf(lastEvent, NOW))
      }
    }
  })
})

describe('feedCursorOf', () => {
  it('encodes the event position under the given clock', () => {
    expect(decodeCursor(feedCursorOf(today, NOW))).toEqual({
      nowMs: NOW,
      bucket: 0,
      t: Date.parse('2026-10-03T20:00:00.000Z'),
      uri: today.uri,
    })
  })

  it('round-trips an undated event through the inf timestamp form', () => {
    const cursor = feedCursorOf(undated, NOW)
    expect(cursor).toContain('|inf|')
    expect(decodeCursor(cursor)?.t).toBe(Number.POSITIVE_INFINITY)
  })
})

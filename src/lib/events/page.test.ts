import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampLimit,
  compareEventsForFeed,
  decodeCursor,
  dedupeByUri,
  encodeCursor,
  paginateEvents,
} from './page'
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
      const cursor = {
        nowMs: NOW,
        bucket: 0 as const,
        t: Date.parse(e.startsAt ?? '') || Number.POSITIVE_INFINITY,
        uri: e.uri,
      }
      expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor)
    }
    const weird = { nowMs: NOW, bucket: 1 as const, t: 123, uri: 'at://x/a|b' }
    expect(decodeCursor(encodeCursor(weird))).toEqual(weird)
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

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampLimit,
  compareEventsForFeed,
  cursorOfFeedKey,
  decodeCursor,
  dedupeByUri,
  encodeCursor,
} from './page'
import type { FeedCursor } from './page'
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

describe('cursorOfFeedKey', () => {
  it('addresses a feed position from a sort key, bucket derived from it', () => {
    // The SQL page builds its next cursor from the window's last sort key
    // rather than from a hydrated event, so this is the encoder that matters.
    const key = { t: Date.parse(today.startsAt ?? ''), uri: today.uri }
    expect(decodeCursor(cursorOfFeedKey(key, NOW))).toEqual({
      nowMs: NOW,
      bucket: 0,
      t: key.t,
      uri: key.uri,
    })
    const pastKey = { t: Date.parse(past1.startsAt ?? ''), uri: past1.uri }
    expect(decodeCursor(cursorOfFeedKey(pastKey, NOW))?.bucket).toBe(1)
    // An undated event sorts last among the upcoming ones.
    expect(
      decodeCursor(
        cursorOfFeedKey({ t: Number.POSITIVE_INFINITY, uri: undated.uri }, NOW),
      ),
    ).toEqual({
      nowMs: NOW,
      bucket: 0,
      t: Number.POSITIVE_INFINITY,
      uri: undated.uri,
    })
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

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PAGE_SIZE,
  FEED_CLOCK_QUANTUM_MS,
  MAX_PAGE_SIZE,
  MAX_PG_ISO_MS,
  MIN_PG_ISO_MS,
  clampLimit,
  cursorOfFeedKey,
  decodeCursor,
  dedupeByUri,
  encodeCursor,
  feedClockMs,
  normalizePageRequest,
} from './page.ts'
import type { FeedCursor } from './page.ts'
import type { VenueEvent } from './types.ts'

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

const past1 = makeEvent('past1', '2026-09-20T20:00:00.000Z')
const today = makeEvent('today', '2026-10-03T20:00:00.000Z')
const undated = makeEvent('undated')

describe('cursor codec', () => {
  it('round-trips dated, undated, and pipe-containing uris', () => {
    for (const e of [today, past1, undated]) {
      const t = Date.parse(e.startsAt ?? '') || Number.POSITIVE_INFINITY
      const cursor: FeedCursor = {
        nowMs: NOW,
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
    const past = Date.parse('2026-09-20T20:00:00.000Z')
    expect(decodeCursor(`v1|${NOW}|0|${past}|at://x`)?.bucket).toBe(1)
    const future = Date.parse('2026-11-01T20:00:00.000Z')
    expect(decodeCursor(`v1|${NOW}|1|${future}|at://x`)?.bucket).toBe(0)
    expect(decodeCursor(`v1|${NOW}|1|inf|at://x`)?.bucket).toBe(0)
    expect(decodeCursor(`v1|${NOW}|2|${past}|at://x`)).toBeNull()
  })

  it('refuses a clock the readers could not render as a timestamp', () => {
    expect(decodeCursor(`v1|1e21|0|0|at://x`)).toBeNull()
    expect(decodeCursor(`v1|-1e21|0|0|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${Number.MAX_VALUE}|0|0|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${MAX_PG_ISO_MS}|0|0|at://x`)?.nowMs).toBe(
      MAX_PG_ISO_MS,
    )
    expect(decodeCursor(`v1|${MIN_PG_ISO_MS}|0|0|at://x`)?.nowMs).toBe(
      MIN_PG_ISO_MS,
    )
  })

  it('rejects malformed cursors instead of throwing', () => {
    expect(decodeCursor(undefined)).toBeNull()
    expect(decodeCursor('')).toBeNull()
    expect(decodeCursor(`v2|${NOW}|0|123|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|9|123|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|0|notanumber|at://x`)).toBeNull()
    expect(decodeCursor(`v1|${NOW}|0|123|`)).toBeNull()
    expect(decodeCursor('v1|notaclock|0|123|at://x')).toBeNull()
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
    const key = { t: Date.parse(today.startsAt ?? ''), uri: today.uri }
    expect(decodeCursor(cursorOfFeedKey(key, NOW))).toEqual({
      nowMs: NOW,
      bucket: 0,
      t: key.t,
      uri: key.uri,
    })
    const pastKey = { t: Date.parse(past1.startsAt ?? ''), uri: past1.uri }
    expect(decodeCursor(cursorOfFeedKey(pastKey, NOW))?.bucket).toBe(1)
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

describe('feedClockMs', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('floors to the quantum, leaving a boundary alone', () => {
    expect(feedClockMs(NOW)).toBe(NOW)
    expect(feedClockMs(NOW + 1)).toBe(NOW)
    expect(feedClockMs(NOW + FEED_CLOCK_QUANTUM_MS - 1)).toBe(NOW)
    expect(feedClockMs(NOW + FEED_CLOCK_QUANTUM_MS)).toBe(
      NOW + FEED_CLOCK_QUANTUM_MS,
    )
  })

  it('is idempotent, so a re-read of a minted clock cannot shift it', () => {
    const once = feedClockMs(NOW + 97_123)
    expect(feedClockMs(once)).toBe(once)
  })

  it('reads the wall clock when given none', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW + 61_000)
    expect(feedClockMs()).toBe(NOW)
  })
})

describe('normalizePageRequest', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a cursor that does not decode as a first page', () => {
    const request = normalizePageRequest({ cursor: 'junk' })
    expect(request.cursor).toBeUndefined()
    expect(request.resume).toBeNull()
  })

  it('mints a first page clock on the quantum, not the wall clock', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW + 83_456)
    expect(normalizePageRequest({}).nowMs).toBe(NOW)
  })

  it('gives two sessions a quantum apart different clocks', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW + FEED_CLOCK_QUANTUM_MS)
    expect(normalizePageRequest({}).nowMs).toBe(NOW + FEED_CLOCK_QUANTUM_MS)
  })

  it('hands back the cursor clock verbatim, whatever the wall clock says', () => {
    const cursor = cursorOfFeedKey({ t: NOW, uri: today.uri }, NOW)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW + 10 * FEED_CLOCK_QUANTUM_MS)
    expect(normalizePageRequest({ cursor }).nowMs).toBe(NOW)
  })

  it('keeps a real cursor and what it decodes to', () => {
    const cursor = encodeCursor({
      nowMs: NOW,
      bucket: 0,
      t: Date.parse(today.startsAt ?? ''),
      uri: today.uri,
    })
    const request = normalizePageRequest({ cursor })
    expect(request.cursor).toBe(cursor)
    expect(request.resume?.nowMs).toBe(NOW)
  })

  it('gives every out-of-range limit the same answer', () => {
    expect(normalizePageRequest({}).limit).toBe(DEFAULT_PAGE_SIZE)
    expect(normalizePageRequest({ limit: 99999 }).limit).toBe(MAX_PAGE_SIZE)
  })
})

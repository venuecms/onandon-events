import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampLimit,
  cursorOfFeedKey,
  decodeCursor,
  dedupeByUri,
  encodeCursor,
  moreEventsFrom,
  normalizePageRequest,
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

const past1 = makeEvent('past1', '2026-09-20T20:00:00.000Z')
const today = makeEvent('today', '2026-10-03T20:00:00.000Z')
const undated = makeEvent('undated')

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

describe('normalizePageRequest', () => {
  it('reads a cursor that does not decode as a first page', () => {
    const request = normalizePageRequest({ cursor: 'junk' })
    expect(request.cursor).toBeUndefined()
    expect(request.resume).toBeNull()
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

describe('moreEventsFrom (VEN-1037)', () => {
  const did = 'did:plc:a'
  const events = [
    { did, rkey: '1' },
    { did, rkey: '2' },
    { did, rkey: '2' },
    { did, rkey: '3' },
  ]

  it('drops the event the page is about, dedupes, and caps the list', () => {
    expect(moreEventsFrom(events, { did, rkey: '2' }, 4)).toEqual([
      { did, rkey: '1' },
      { did, rkey: '3' },
    ])
    expect(moreEventsFrom(events, { did, rkey: '2' }, 1)).toEqual([
      { did, rkey: '1' },
    ])
  })

  it('matches collection-blind, so a twin of the current event cannot lead the strip', () => {
    // The store can hold one record under two collection variants with the
    // same (did, rkey) — different uris. A uri comparison would keep the
    // current event's twin in a strip of "other" events.
    const twins = [
      { did, rkey: 'x', uri: `at://${did}/community.lexicon.calendar.event/x` },
      {
        did,
        rkey: 'x',
        uri: `at://${did}/events.smokesignal.calendar.event/x`,
      },
      { did, rkey: 'y', uri: `at://${did}/community.lexicon.calendar.event/y` },
    ]
    expect(moreEventsFrom(twins, { did, rkey: 'x' }, 4)).toEqual([twins[2]])
  })

  it('is empty when the account has nothing else', () => {
    expect(moreEventsFrom([events[0]], { did, rkey: '1' }, 4)).toEqual([])
  })
})

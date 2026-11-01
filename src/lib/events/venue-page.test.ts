import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '#/test/event'
import { usePgStore } from '#/test/store-fixture'
import { compareEventsForFeed } from './page'
import type * as JetstreamModule from './jetstream'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

// The venue page's read (VEN-862): one page of a repo's events in feed
// order, reading only the rows it returns rather than the repo's whole
// history. One path since VEN-980 — the scan fallback existed for a redis
// feed index that could be mid-backfill, and went with it — so what these
// assert is the page sequence itself: every event, in feed order, this repo's
// only, terminating.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'

// The undated fixture is the reason createdAt sits inside the horizon: with
// no start or end, createdAt is the retention clock, and every read imposes
// the horizon.
function makeEvent(rkey: string, startsAt?: string): VenueEvent {
  return makeTestEvent(VENUE, rkey, {
    name: `Event ${rkey}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...(startsAt ? { startsAt } : {}),
  })
}

const EVENTS = [
  makeEvent('up1', '2026-10-04T20:00:00.000Z'),
  makeEvent('up2', '2026-10-05T20:00:00.000Z'),
  makeEvent('up3', '2026-10-06T20:00:00.000Z'),
  makeEvent('undated'),
  makeEvent('past1', '2026-09-20T20:00:00.000Z'),
  // Another repo's event, so a page that leaked it would be visible.
  makeTestEvent('did:plc:other', 'foreign', {
    name: 'Event foreign',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-04T21:00:00.000Z',
  }),
]

const ORDER = [...EVENTS]
  .filter((e) => e.did === VENUE)
  .sort((a, b) => compareEventsForFeed(a, b, NOW))
  .map((e) => e.rkey)

let jetstream: typeof JetstreamModule
let store: typeof StoreModule

usePgStore({ nowMs: NOW })

beforeEach(async () => {
  vi.resetModules()
  store = await import('./store')
  jetstream = await import('./jetstream')
  await store.upsertEvents(EVENTS)
})

async function walkAll(limit: number): Promise<string[]> {
  const seen: string[] = []
  let cursor: string | null = null
  for (let guard = 0; guard < 20; guard++) {
    const page = await jetstream.getVenueEventsPage(
      VENUE,
      { cursor, limit },
      NOW,
    )
    seen.push(...page.events.map((e) => e.rkey))
    if (!page.nextCursor) return seen
    cursor = page.nextCursor
  }
  throw new Error('pagination did not terminate')
}

describe('getVenueEventsPage', () => {
  it('pages one repo through every bucket boundary, in feed order', async () => {
    expect(await walkAll(2)).toEqual(ORDER)
    const first = await jetstream.getVenueEventsPage(VENUE, { limit: 2 }, NOW)
    expect(first.matched).toBe(ORDER.length)
    expect(first.events.every((e) => e.did === VENUE)).toBe(true)
  })

  it('answers an empty page for a repo it has nothing for', async () => {
    expect(
      await jetstream.getVenueEventsPage('did:plc:nobody', { limit: 2 }, NOW),
    ).toEqual({ events: [], nextCursor: null, matched: 0 })
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '../test/event.ts'
import { usePgStore } from '../test/store-fixture.ts'
import type * as JetstreamModule from './jetstream.ts'
import type * as StoreModule from './store.ts'
import type { VenueEvent } from './types.ts'

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'

// createdAt must sit inside the horizon: it is an undated event's retention clock.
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
  makeTestEvent('did:plc:other', 'foreign', {
    name: 'Event foreign',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-04T21:00:00.000Z',
  }),
]

const ORDER = ['up1', 'up2', 'up3', 'undated', 'past1']

let jetstream: typeof JetstreamModule
let store: typeof StoreModule

usePgStore({ nowMs: NOW })

beforeEach(async () => {
  vi.resetModules()
  store = await import('./store.ts')
  jetstream = await import('./jetstream.ts')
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

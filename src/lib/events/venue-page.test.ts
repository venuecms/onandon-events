import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import { compareEventsForFeed } from './page'
import type * as JetstreamModule from './jetstream'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

// The venue page's two-path read (VEN-862): the index path answers a page
// without reading the repo's whole history, and the scan is the fallback for
// whatever it declines — currently a feed index still backfilling. The point
// of these tests is that the fallback is *equivalent*, not merely present:
// the pages a viewer gets must not depend on which path served them.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'
const FEED_INDEX_KEY = 'venue:v1:events:by-start-instant:v1'

function makeEvent(rkey: string, startsAt?: string): VenueEvent {
  return {
    uri: `at://${VENUE}/community.lexicon.calendar.event/${rkey}`,
    did: VENUE,
    rkey,
    name: `Event ${rkey}`,
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...(startsAt ? { startsAt } : {}),
  }
}

const EVENTS = [
  makeEvent('up1', '2026-10-04T20:00:00.000Z'),
  makeEvent('up2', '2026-10-05T20:00:00.000Z'),
  makeEvent('up3', '2026-10-06T20:00:00.000Z'),
  makeEvent('undated'),
  makeEvent('past1', '2026-09-20T20:00:00.000Z'),
  // Another repo's event, so a page that leaked it would be visible.
  {
    ...makeEvent('foreign', '2026-10-04T21:00:00.000Z'),
    did: 'did:plc:other',
    uri: 'at://did:plc:other/community.lexicon.calendar.event/foreign',
  },
]

const ORDER = [...EVENTS]
  .filter((e) => e.did === VENUE)
  .sort((a, b) => compareEventsForFeed(a, b, NOW))
  .map((e) => e.rkey)

let jetstream: typeof JetstreamModule
let store: typeof StoreModule
let fake: FakeRedis

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('REDIS_URL', 'redis://fake')
  fake = new FakeRedis()
  const g = globalThis as Record<string, unknown>
  delete g['__venue_events_memory_store__']
  g['__venue_events_redis_client__'] = Promise.resolve(fake)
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
  it('pages one repo through the index path', async () => {
    await store.rebuildFeedIndex()
    expect(await walkAll(2)).toEqual(ORDER)
    const first = await jetstream.getVenueEventsPage(VENUE, { limit: 2 }, NOW)
    expect(first.matched).toBe(ORDER.length)
  })

  it('serves the same pages off the scan when the index declines', async () => {
    // A feed index short of the order index is the backfill gap
    // loadVenueEventsPage refuses to answer under, because the events missing
    // from it would silently vanish from the venue page.
    await fake.del(FEED_INDEX_KEY)
    expect(await store.loadVenueEventsPage(VENUE, { limit: 2 }, NOW)).toBeNull()
    expect(await walkAll(2)).toEqual(ORDER)
    const first = await jetstream.getVenueEventsPage(VENUE, { limit: 2 }, NOW)
    expect(first.matched).toBe(ORDER.length)
    expect(first.events.every((e) => e.did === VENUE)).toBe(true)
  })

  it('answers an empty page for a repo it has nothing for', async () => {
    await store.rebuildFeedIndex()
    expect(
      await jetstream.getVenueEventsPage('did:plc:nobody', { limit: 2 }, NOW),
    ).toEqual({ events: [], nextCursor: null, matched: 0 })
  })
})

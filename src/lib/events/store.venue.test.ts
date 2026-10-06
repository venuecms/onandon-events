import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import { compareEventsForFeed, decodeCursor, paginateEvents } from './page'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

// Paged by-repo reads (VEN-862). /venues/$did used to render every event a
// repo ever published — a megabyte of HTML for an aggregator, and a payload
// read per indexed event to sort it. These tests assert both the result (the
// same ordering and slicing the feed's pages have) and the cost, by counting
// the payload keys the fake client is asked for.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'
// Shares a prefix with VENUE up to the authority separator: narrowing by
// `at://<did>/` must not let one repo's events leak onto the other's page.
const NEIGHBOUR = 'did:plc:venuecms'
const OTHER = 'did:plc:other'

function makeEvent(
  did: string,
  rkey: string,
  overrides: Partial<VenueEvent> = {},
): VenueEvent {
  return {
    uri: `at://${did}/community.lexicon.calendar.event/${rkey}`,
    did,
    rkey,
    name: `Event ${rkey}`,
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

// Seven events for the venue under test — four upcoming, two past, one
// undated, so every bucket the sort distinguishes is wider than a page — plus
// two repos' worth of events that must never appear on its page.
const VENUE_EVENTS = [
  makeEvent(VENUE, 'up1', { startsAt: '2026-10-04T20:00:00.000Z' }),
  makeEvent(VENUE, 'up2', { startsAt: '2026-10-05T20:00:00.000Z' }),
  makeEvent(VENUE, 'up3', { startsAt: '2026-10-06T20:00:00.000Z' }),
  makeEvent(VENUE, 'up4', { startsAt: '2026-10-07T20:00:00.000Z' }),
  makeEvent(VENUE, 'undated'),
  makeEvent(VENUE, 'past1', { startsAt: '2026-09-20T20:00:00.000Z' }),
  makeEvent(VENUE, 'past2', { startsAt: '2026-10-02T20:00:00.000Z' }),
]
const FOREIGN_EVENTS = [
  makeEvent(NEIGHBOUR, 'near', { startsAt: '2026-10-04T21:00:00.000Z' }),
  makeEvent(OTHER, 'far', { startsAt: '2026-10-05T21:00:00.000Z' }),
]
const ALL_EVENTS = [...VENUE_EVENTS, ...FOREIGN_EVENTS]

let store: typeof StoreModule
let fake: FakeRedis
let payloadReads: string[]

async function loadFixture(events: VenueEvent[] = ALL_EVENTS) {
  await store.upsertEvents(events)
  await store.rebuildFeedIndex()
  payloadReads = []
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('REDIS_URL', 'redis://fake')
  fake = new FakeRedis()
  payloadReads = []
  const realMGet = fake.mGet.bind(fake)
  fake.mGet = async (keys: string[]) => {
    payloadReads.push(...keys.filter((k) => k.startsWith('venue:v1:event:')))
    return realMGet(keys)
  }
  const g = globalThis as Record<string, unknown>
  delete g['__venue_events_memory_store__']
  g['__venue_events_redis_client__'] = Promise.resolve(fake)
  store = await import('./store')
})

// The ordering a venue's pages have to reproduce, derived from the shared
// comparator rather than restated by hand.
function venueOrder(events: VenueEvent[] = VENUE_EVENTS): string[] {
  return [...events]
    .sort((a, b) => compareEventsForFeed(a, b, NOW))
    .map((e) => e.rkey)
}

// Walk every page the way the client does: follow nextCursor, and serve each
// later page under the clock the first one pinned.
async function walkAll(did: string, limit: number): Promise<string[]> {
  const seen: string[] = []
  let cursor: string | null = null
  for (let guard = 0; guard < 20; guard++) {
    const nowMs = decodeCursor(cursor)?.nowMs ?? NOW
    const page = await store.loadVenueEventsPage(did, { cursor, limit }, nowMs)
    if (!page) throw new Error('expected the index path to serve this page')
    seen.push(...page.events.map((e) => e.rkey))
    if (!page.nextCursor) return seen
    cursor = page.nextCursor
  }
  throw new Error('pagination did not terminate')
}

describe('loadVenueEventsPage (redis path)', () => {
  it('serves the first page in feed order, narrowed to the repo', async () => {
    await loadFixture()
    const page = await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(venueOrder().slice(0, 3))
    // Across all pages, not just this one — what the page's follow gate and
    // empty state ask about.
    expect(page?.matched).toBe(VENUE_EVENTS.length)
    expect(page?.nextCursor).not.toBeNull()
  })

  it('reads only the page it returns, not the repo whole history', async () => {
    await loadFixture()
    await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)
    // This is the whole point: the aggregator repo measured on production had
    // thousands of events, every one of which was read to render its page.
    expect(payloadReads).toHaveLength(3)
  })

  it('pages through the repo whole history without gaps or repeats', async () => {
    await loadFixture()
    expect(await walkAll(VENUE, 2)).toEqual(venueOrder())
  })

  it('matches the scan path page for page', async () => {
    await loadFixture()
    const sorted = [...VENUE_EVENTS].sort((a, b) =>
      compareEventsForFeed(a, b, NOW),
    )
    let cursor: string | null = null
    for (let page = 0; page < 4; page++) {
      const viaIndex = await store.loadVenueEventsPage(
        VENUE,
        { cursor, limit: 2 },
        NOW,
      )
      const viaScan = paginateEvents(sorted, { cursor, limit: 2 }, NOW)
      expect(viaIndex?.events.map((e) => e.rkey)).toEqual(
        viaScan.events.map((e) => e.rkey),
      )
      expect(viaIndex?.nextCursor).toBe(viaScan.nextCursor)
      if (!viaScan.nextCursor) break
      cursor = viaScan.nextCursor
    }
  })

  it('never serves a repo whose DID merely prefixes the one asked for', async () => {
    await loadFixture()
    // `at://did:plc:venue/` vs `at://did:plc:venuecms/`: the authority
    // separator is what keeps these apart, and dropping it would put a
    // neighbour's events on this venue page.
    const page = await store.loadVenueEventsPage(VENUE, { limit: 50 }, NOW)
    expect(page?.events.every((e) => e.did === VENUE)).toBe(true)
    const neighbour = await store.loadVenueEventsPage(
      NEIGHBOUR,
      { limit: 50 },
      NOW,
    )
    expect(neighbour?.events.map((e) => e.rkey)).toEqual(['near'])
  })

  it('answers an empty page for a repo with nothing indexed', async () => {
    await loadFixture()
    const page = await store.loadVenueEventsPage(
      'did:plc:nobody',
      { limit: 3 },
      NOW,
    )
    expect(page).toEqual({ events: [], nextCursor: null, matched: 0 })
    // No candidates means no payload read at all.
    expect(payloadReads).toHaveLength(0)
  })

  it('answers an empty page for a blank did and an empty store', async () => {
    expect(await store.loadVenueEventsPage('  ', { limit: 3 }, NOW)).toEqual({
      events: [],
      nextCursor: null,
      matched: 0,
    })
    expect(await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)).toEqual({
      events: [],
      nextCursor: null,
      matched: 0,
    })
  })

  it('declines while the feed index is still backfilling', async () => {
    // A short feed index would silently drop the events missing from it, so
    // the fast path hands the request to the scan instead — the same contract
    // loadFeedPage has.
    await store.upsertEvents(ALL_EVENTS)
    await fake.del('venue:v1:events:by-start-instant:v1')
    expect(await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)).toBeNull()
    await store.rebuildFeedIndex()
    const page = await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(venueOrder().slice(0, 3))
  })

  it('still resumes past a window whose payloads vanished', async () => {
    await loadFixture()
    const order = venueOrder()
    // Remove the first page's payloads (not their index entries) between the
    // index read and the hydration: the page shortens, but its cursor comes
    // from the window's last sort key, so the next page resumes past the hole
    // instead of stranding the rest of the venue history.
    for (const rkey of order.slice(0, 2)) {
      await fake.del(
        `venue:v1:event:at://${VENUE}/community.lexicon.calendar.event/${rkey}`,
      )
    }
    const page = await store.loadVenueEventsPage(VENUE, { limit: 2 }, NOW)
    expect(page?.events).toEqual([])
    expect(page?.nextCursor).not.toBeNull()
    const next = await store.loadVenueEventsPage(
      VENUE,
      { cursor: page?.nextCursor, limit: 2 },
      NOW,
    )
    expect(next?.events.map((e) => e.rkey)).toEqual(order.slice(2, 4))
  })
})

describe('loadVenueEventsPage (memory path)', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', '')
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    delete g['__venue_events_redis_client__']
    store = await import('./store')
  })

  it('pages the same way without a redis server', async () => {
    await store.upsertEvents(ALL_EVENTS)
    expect(await walkAll(VENUE, 2)).toEqual(venueOrder())
    const page = await store.loadVenueEventsPage(VENUE, { limit: 3 }, NOW)
    expect(page?.matched).toBe(VENUE_EVENTS.length)
    expect(page?.events.every((e) => e.did === VENUE)).toBe(true)
  })
})

describe('loadEventUrisByDids', () => {
  it('reports an entry per requested repo, empty when it published nothing', async () => {
    await loadFixture()
    const byDid = await store.loadEventUrisByDids([
      VENUE,
      'did:plc:nobody',
      ' ',
      VENUE,
    ])
    // Deduped, blanks dropped — and "no events" stays distinguishable from
    // "not asked about", which is the follow gate's whole question.
    expect([...byDid.keys()]).toEqual([VENUE, 'did:plc:nobody'])
    expect(byDid.get(VENUE)).toHaveLength(VENUE_EVENTS.length)
    expect(byDid.get('did:plc:nobody')).toEqual([])
    // URIs only: deciding who published what costs no payload read.
    expect(payloadReads).toHaveLength(0)
  })

  it('keeps one URI past perDidLimit, so at-the-limit stays distinct', async () => {
    await loadFixture()
    // The cap's verdict is "more than N", so N+1 must come back when there
    // are more than N — otherwise a repo exactly at the limit and one over it
    // would be indistinguishable and both would lose their derived name.
    const limit = VENUE_EVENTS.length - 2
    const byDid = await store.loadEventUrisByDids([VENUE], {
      perDidLimit: limit,
    })
    expect(byDid.get(VENUE)).toHaveLength(limit + 1)

    // At or under the limit, the whole set survives.
    const roomy = await store.loadEventUrisByDids([VENUE], {
      perDidLimit: VENUE_EVENTS.length,
    })
    expect(roomy.get(VENUE)).toHaveLength(VENUE_EVENTS.length)
    expect(payloadReads).toHaveLength(0)
  })
})

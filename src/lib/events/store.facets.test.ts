import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import { filterEvents } from './filter'
import { geoCellId } from './geo'
import { compareEventsForFeed, decodeCursor } from './page'
import type * as StoreModule from './store'
import type { EventFilters, VenueEvent } from './types'

// Mode / artist / geo filtered feed pages served from indexes (VEN-863), and
// the streaming filter that covers whatever the indexes only narrow to a
// superset. Like store.feed.test.ts these assert both the result — identical
// to filtering the whole store — and the cost, by counting the payload keys
// the fake client is asked for.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')

const MODE_KEY = 'venue:v1:mode:inperson'
const META_KEY = 'venue:v1:meta'
const FACET_META_FIELD = 'facet-index'

function makeEvent(
  rkey: string,
  overrides: Partial<VenueEvent> = {},
): VenueEvent {
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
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

// The (did, rkey) pair a sidecar is keyed by (VEN-847).
function target(e: VenueEvent) {
  return { did: e.did, rkey: e.rkey }
}

function at(lat: number, lng: number) {
  return { latitude: String(lat), longitude: String(lng) }
}

// Berlin, and a point ~65 km out — far enough to fall outside a 10 km search
// while still sharing its covering cells, which is what makes the grid's
// payload re-check observable.
const BERLIN = { lat: 52.0, lng: 13.0 }
const NEARBY = at(52.02, 13.02)
const SAME_CELL_FAR = at(52.5, 13.5)

const EVENTS = [
  makeEvent('inp1', {
    startsAt: '2026-10-04T20:00:00.000Z',
    mode: 'inperson',
    locations: [NEARBY],
  }),
  makeEvent('virt', {
    startsAt: '2026-10-05T20:00:00.000Z',
    mode: 'virtual',
  }),
  makeEvent('inp2', {
    startsAt: '2026-10-06T20:00:00.000Z',
    mode: 'inperson',
    locations: [SAME_CELL_FAR],
  }),
  makeEvent('hyb', {
    startsAt: '2026-10-07T20:00:00.000Z',
    mode: 'hybrid',
    locations: [{ name: 'Berghain', locality: 'Berlin' }],
  }),
  makeEvent('past', {
    startsAt: '2026-09-20T20:00:00.000Z',
    mode: 'inperson',
  }),
]

const NO_FILTERS: EventFilters = {}

let store: typeof StoreModule
let fake: FakeRedis
let payloadReads: string[]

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

// A store whose indexes are all built — the steady state every read path
// assumes. rebuildFeedIndex is what marks the facet indexes trustworthy.
async function loadFixture(events: VenueEvent[] = EVENTS) {
  await store.upsertEvents(events)
  await store.rebuildFeedIndex()
  payloadReads = []
}

// The answer the old load-everything path would have given: filter the whole
// store, sort it, and read off the rkeys. Every index path has to agree with
// this, which is the only claim that actually matters.
function expected(filters: EventFilters, events = EVENTS): string[] {
  return filterEvents(events, filters)
    .sort((a, b) => compareEventsForFeed(a, b, NOW))
    .map((e) => e.rkey)
}

// Walk every page the way the client does: follow nextCursor, and serve each
// later page under the clock the first one pinned.
async function walkAll(
  filters: EventFilters,
  limit: number,
): Promise<string[]> {
  const seen: string[] = []
  let cursor: string | null = null
  for (let guard = 0; guard < 50; guard++) {
    const nowMs = decodeCursor(cursor)?.nowMs ?? NOW
    const page = await store.loadFeedPage(filters, { cursor, limit }, nowMs)
    if (!page) throw new Error('expected the index path to serve this page')
    seen.push(...page.events.map((e) => e.rkey))
    if (!page.nextCursor) return seen
    cursor = page.nextCursor
  }
  throw new Error('pagination did not terminate')
}

describe('mode is served from a set per mode', () => {
  it('narrows without reading a payload outside the page', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 2 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(
      expected({ mode: 'inperson' }).slice(0, 2),
    )
    // The mode set plus the feed index answered the page; only the two
    // payloads the page returns were read.
    expect(payloadReads).toHaveLength(2)
  })

  it('counts the matches exactly, from the set and not from payloads', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 2 },
      NOW,
    )
    expect(page?.matched).toBe(3)
    expect(page?.matchedExact).toBe(true)
    // total stays the global index size — the "N events aggregated" headline.
    expect(page?.total).toBe(EVENTS.length)
  })

  it('pages through a mode without gaps or repeats', async () => {
    await loadFixture()
    expect(await walkAll({ mode: 'inperson' }, 2)).toEqual(
      expected({ mode: 'inperson' }),
    )
  })

  it('answers a mode nothing carries as an empty page', async () => {
    await loadFixture()
    // Unlike the text index, the mode sets have no pre-index era to account
    // for once they are marked built, so an empty set is authoritative.
    const page = await store.loadFeedPage(
      { mode: 'virtual' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['virt'])
    const none = await store.loadFeedPage(
      { mode: 'nonsense' },
      { limit: 5 },
      NOW,
    )
    expect(none?.events).toEqual([])
    expect(none?.matched).toBe(0)
  })

  it('leaves the set an event moves out of', async () => {
    await loadFixture()
    const moved = { ...EVENTS[0], mode: 'virtual' as const }
    await store.upsertEvents([moved])
    expect(await fake.sMembers(MODE_KEY)).not.toContain(moved.uri)
    expect(await fake.sMembers('venue:v1:mode:virtual')).toContain(moved.uri)
  })

  it('drops a deleted event from the set', async () => {
    await loadFixture()
    await store.deleteEvent(EVENTS[0].uri)
    expect(await fake.sMembers(MODE_KEY)).not.toContain(EVENTS[0].uri)
  })
})

describe('the facet indexes are only trusted once a walk has built them', () => {
  // The hazard this guards: ingestion writes into the same sets, so a store
  // carrying events from before the index existed can have a *non-empty*
  // mode set that is still missing most of them. Narrowing through it would
  // not slow the feed down, it would silently drop events.
  async function withUnbuiltFacets() {
    await store.upsertEvents(EVENTS)
    await store.rebuildFeedIndex()
    await fake.hDel(META_KEY, FACET_META_FIELD)
    payloadReads = []
  }

  it('still answers correctly, by streaming instead of narrowing', async () => {
    await withUnbuiltFacets()
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(
      expected({ mode: 'inperson' }),
    )
    expect(page?.matched).toBe(3)
    // Exact because the walk reached the end of the feed, not because the
    // index vouched for it.
    expect(page?.matchedExact).toBe(true)
  })

  it('does not lose an event missing from a half-filled set', async () => {
    await withUnbuiltFacets()
    // One event's membership torn out, exactly as a pre-index event looks.
    await fake.sRem(MODE_KEY, EVENTS[0].uri)
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toContain('inp1')
  })

  it('narrows again as soon as the rebuild marks them built', async () => {
    await withUnbuiltFacets()
    // The feed index is already whole, so the walk writes no scores — it runs
    // purely to re-mark the facet indexes.
    expect(await store.rebuildFeedIndex()).toBe(0)
    payloadReads = []
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 2 },
      NOW,
    )
    expect(payloadReads).toHaveLength(2)
    expect(page?.matchedExact).toBe(true)
  })

  it('backfills the sets for events stored before they existed', async () => {
    // A store written by the previous build: payloads and order index, no
    // facet sets and no marker.
    await store.upsertEvents(EVENTS)
    for (const mode of ['inperson', 'virtual', 'hybrid']) {
      await fake.del(`venue:v1:mode:${mode}`)
    }
    await fake.hDel(META_KEY, FACET_META_FIELD)
    await store.rebuildFeedIndex()
    expect((await fake.sMembers(MODE_KEY)).sort()).toEqual(
      EVENTS.filter((e) => e.mode === 'inperson')
        .map((e) => e.uri)
        .sort(),
    )
  })
})

describe('artist is served from a set per name, fed by the extras sidecar', () => {
  const ARTISTS = [{ name: 'Kali Malone', order: 0 }]

  it('narrows to the events the sidecar credits', async () => {
    await loadFixture()
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    payloadReads = []
    const page = await store.loadFeedPage(
      { artist: 'Kali Malone' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['inp1'])
    expect(page?.events[0].artists).toEqual(ARTISTS)
    // One candidate from the artist set, so one payload — where the old path
    // read every event in the store to find it.
    expect(payloadReads).toHaveLength(1)
    expect(page?.matched).toBe(1)
    expect(page?.matchedExact).toBe(true)
  })

  // Jetstream applies an event and its extras commit concurrently, so either
  // can land first. The sidecar-first order is the dangerous one: upsertExtras
  // can only index events it can already see, and nothing re-upserts the
  // event afterwards (the backfill rev-skips an unchanged repo), so a credit
  // missed here would be missed permanently.
  it('indexes the credit when the sidecar lands before the event', async () => {
    const late = makeEvent('late', {
      startsAt: '2026-10-09T20:00:00.000Z',
      mode: 'inperson',
    })
    await store.upsertExtras(target(late), ARTISTS)
    await store.upsertEvents([...EVENTS, late])
    await store.rebuildFeedIndex()
    expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
      late.uri,
    ])
    const page = await store.loadFeedPage(
      { artist: 'Kali Malone' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['late'])
  })

  it('matches the name case-insensitively, like filterEvents', async () => {
    await loadFixture()
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    const page = await store.loadFeedPage(
      { artist: 'kali malone' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['inp1'])
  })

  it('leaves the set an event is no longer credited to', async () => {
    await loadFixture()
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    await store.upsertExtras(target(EVENTS[0]), [
      { name: 'Ellen Arkbro', order: 0 },
    ])
    const page = await store.loadFeedPage(
      { artist: 'Kali Malone' },
      { limit: 5 },
      NOW,
    )
    expect(page?.events).toEqual([])
    expect(await fake.sMembers('venue:v1:artist:ellen arkbro')).toEqual([
      EVENTS[0].uri,
    ])
  })

  it('drops the credits when the sidecar is deleted', async () => {
    await loadFixture()
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    await store.deleteExtras(target(EVENTS[0]))
    expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([])
  })

  it('drops the credits when the event itself is deleted', async () => {
    await loadFixture()
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    await store.deleteEvent(EVENTS[0].uri)
    expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([])
  })

  // The artist set is the union of the record's own artists and the
  // sidecar's, written by two independent writers. Either one dropping a
  // credit the other still asserts would un-index an event that mergeArtists
  // goes on serving — and a narrowed page has no payload re-check to catch
  // the miss.
  describe('when the record carries the same credit as the sidecar', () => {
    const SELF = makeEvent('own', {
      startsAt: '2026-10-08T20:00:00.000Z',
      mode: 'inperson',
      artists: ARTISTS,
    })

    it('keeps the record half when the sidecar is re-credited away', async () => {
      await loadFixture([...EVENTS, SELF])
      await store.upsertExtras(target(SELF), ARTISTS)
      await store.upsertExtras(target(SELF), [
        { name: 'Ellen Arkbro', order: 0 },
      ])
      expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
        SELF.uri,
      ])
    })

    it('keeps the record half when the sidecar is deleted', async () => {
      await loadFixture([...EVENTS, SELF])
      await store.upsertExtras(target(SELF), ARTISTS)
      await store.deleteExtras(target(SELF))
      expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
        SELF.uri,
      ])
      const page = await store.loadFeedPage(
        { artist: 'Kali Malone' },
        { limit: 5 },
        NOW,
      )
      expect(page?.events.map((e) => e.rkey)).toEqual(
        expected({ artist: 'Kali Malone' }, [...EVENTS, SELF]),
      )
    })

    it('keeps the sidecar half when the record drops the credit', async () => {
      await loadFixture([...EVENTS, SELF])
      await store.upsertExtras(target(SELF), ARTISTS)
      // The record is re-ingested without its artists; the sidecar still
      // credits them, so the event stays in the set.
      await store.upsertEvents([{ ...SELF, artists: undefined }])
      expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
        SELF.uri,
      ])
    })
  })

  it('backfills credits that landed before the index existed', async () => {
    await store.upsertEvents(EVENTS)
    await store.upsertExtras(target(EVENTS[0]), ARTISTS)
    await fake.del('venue:v1:artist:kali malone')
    await fake.hDel(META_KEY, FACET_META_FIELD)
    await store.rebuildFeedIndex()
    expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
      EVENTS[0].uri,
    ])
  })
})

describe('geo is served from grid cells, then re-checked by haversine', () => {
  const NEAR_BERLIN: EventFilters = { ...BERLIN, radius: 10 }

  it('narrows to the covering cells and drops what is only in the cell', async () => {
    await loadFixture()
    // The two coordinate-bearing events sit in the same 1° cell, ~65 km
    // apart. The grid cannot separate them — only the haversine re-check can,
    // which is the whole reason the covering is allowed to be a superset.
    expect(geoCellId(52.02, 13.02)).toBe(geoCellId(52.5, 13.5))
    const page = await store.loadFeedPage(NEAR_BERLIN, { limit: 5 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(expected(NEAR_BERLIN))
    expect(page?.events.map((e) => e.rkey)).toEqual(['inp1'])
  })

  it('reads only the candidates in the cells, not the store', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(NEAR_BERLIN, { limit: 5 }, NOW)
    // Five events in the store, two in the search's cells: the grid read two
    // payloads and the re-check rejected one of them.
    expect(payloadReads).toHaveLength(2)
    expect(page?.matched).toBe(1)
    // The candidate set fit in one window, so the count is real, not a floor.
    expect(page?.matchedExact).toBe(true)
  })

  it('excludes an event with no coordinates, like filterEvents', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(NEAR_BERLIN, { limit: 5 }, NOW)
    expect(page?.events.map((e) => e.rkey)).not.toContain('virt')
  })

  it('follows an event that moves to a different cell', async () => {
    await loadFixture()
    const moved = { ...EVENTS[0], locations: [at(48.85, 2.35)] }
    await store.upsertEvents([moved])
    const berlin = await store.loadFeedPage(NEAR_BERLIN, { limit: 5 }, NOW)
    expect(berlin?.events).toEqual([])
    const paris = await store.loadFeedPage(
      { lat: 48.85, lng: 2.35, radius: 10 },
      { limit: 5 },
      NOW,
    )
    expect(paris?.events.map((e) => e.rkey)).toEqual(['inp1'])
  })

  it('answers a search too wide for the grid by streaming instead', async () => {
    await loadFixture()
    // geoCoveringCells declines a search this wide (see GEO_CELL_CAP), so
    // nothing narrows and the walk's payload re-check does all the work.
    const wide: EventFilters = { ...BERLIN, radius: 20_000 }
    const page = await store.loadFeedPage(wide, { limit: 5 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(expected(wide))
    expect(page?.events.map((e) => e.rkey)).toEqual(['inp1', 'inp2'])
  })

  it('intersects with the other facets rather than replacing them', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(
      { ...BERLIN, radius: 200, mode: 'inperson' },
      { limit: 5 },
      NOW,
    )
    // Both Berlin-area events are in range; only they carry mode=inperson
    // *and* coordinates, and the hybrid Berghain event has no coordinates.
    expect(page?.events.map((e) => e.rkey)).toEqual(
      expected({ ...BERLIN, radius: 200, mode: 'inperson' }),
    )
  })

  it('drops a deleted event from its cell, leaving its neighbours', async () => {
    await loadFixture()
    await store.deleteEvent(EVENTS[0].uri)
    const cell = await fake.sMembers(`venue:v1:geo:${geoCellId(52.02, 13.02)}`)
    expect(cell).not.toContain(EVENTS[0].uri)
    expect(cell).toContain(EVENTS[2].uri)
  })
})

describe('the streaming filter fills a page without reading the store', () => {
  // Sixty events of which six carry the location being filtered on, spread
  // evenly, so a page cannot be filled from one window and the doubling has
  // to walk.
  const MANY = Array.from({ length: 60 }, (_, i) =>
    makeEvent(`e${String(i).padStart(2, '0')}`, {
      startsAt: new Date(NOW + (i + 1) * 3_600_000).toISOString(),
      locations:
        i % 10 === 0 ? [{ name: 'Berghain' }] : [{ name: 'Elsewhere' }],
    }),
  )
  const BERGHAIN: EventFilters = { location: 'Berghain' }

  it('agrees with filtering the whole store, page for page', async () => {
    await loadFixture(MANY)
    expect(await walkAll(BERGHAIN, 2)).toEqual(expected(BERGHAIN, MANY))
  })

  it('terminates with no gaps or repeats across a scroll session', async () => {
    await loadFixture(MANY)
    const seen = await walkAll(BERGHAIN, 2)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(6)
  })

  it('stops once the page is full instead of reading every candidate', async () => {
    await loadFixture(MANY)
    const page = await store.loadFeedPage(BERGHAIN, { limit: 2 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(['e00', 'e10'])
    // It had to walk past the non-matching events in between, but it stopped
    // as soon as a third match proved there was a next page — well short of
    // the 60 payloads the old fallback read.
    expect(payloadReads.length).toBeLessThan(MANY.length)
    expect(payloadReads.length).toBeGreaterThan(2)
  })

  it('reports a floor, not a count, when it stopped early', async () => {
    await loadFixture(MANY)
    const page = await store.loadFeedPage(BERGHAIN, { limit: 2 }, NOW)
    expect(page?.matchedExact).toBe(false)
    // Whatever it found is a real lower bound: at least the page plus the one
    // match that proved there was more.
    expect(page?.matched).toBeGreaterThanOrEqual(3)
    expect(page?.matched).toBeLessThanOrEqual(6)
  })

  it('reports the real count once the walk reaches the end', async () => {
    await loadFixture(MANY)
    const page = await store.loadFeedPage(BERGHAIN, { limit: 10 }, NOW)
    expect(page?.events).toHaveLength(6)
    expect(page?.matched).toBe(6)
    expect(page?.matchedExact).toBe(true)
    expect(page?.nextCursor).toBeNull()
  })

  it('walks past a hole without skipping the survivor behind it', async () => {
    await loadFixture(MANY)
    // An interrupted removal: index entries intact, payload gone.
    await fake.del(`venue:v1:event:${MANY[0].uri}`)
    expect(await walkAll(BERGHAIN, 2)).toEqual(
      expected(BERGHAIN, MANY).filter((rkey) => rkey !== 'e00'),
    )
  })

  it('serves an unfiltered feed the cheap way, with no streaming at all', async () => {
    await loadFixture(MANY)
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 5 }, NOW)
    expect(page?.events).toHaveLength(5)
    expect(page?.matched).toBe(MANY.length)
    expect(page?.matchedExact).toBe(true)
    expect(payloadReads).toHaveLength(5)
  })
})

describe('capacity eviction takes the facet entries with it', () => {
  it('drops the evicted events from their mode set and cells', async () => {
    vi.stubEnv('REDIS_MAX_INDEXED', '2')
    vi.resetModules()
    store = await import('./store')
    await store.upsertEvents(EVENTS)
    await store.trimStore(NOW)
    const live = new Set(await fake.zRange('venue:v1:events:by-start', 0, -1))
    expect(live.size).toBe(2)
    for (const member of await fake.sMembers(MODE_KEY)) {
      expect(live.has(member)).toBe(true)
    }
    for (const e of EVENTS) {
      if (live.has(e.uri) || !e.locations.length) continue
      const cell = `venue:v1:geo:${geoCellId(
        Number(e.locations[0].latitude),
        Number(e.locations[0].longitude),
      )}`
      expect(await fake.sMembers(cell)).not.toContain(e.uri)
    }
  })
})

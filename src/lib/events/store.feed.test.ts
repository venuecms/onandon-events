import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import { compareEventsForFeed, decodeCursor } from './page'
import type * as StoreModule from './store'
import type { EventFilters, VenueEvent } from './types'

// Paged feed reads (VEN-860). The point of loadFeedPage is that it answers a
// page without reading every event body, so these tests assert both the
// result — identical to the scan path's ordering and slicing — and the cost,
// by counting the payload keys the fake client is asked for.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')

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

// A feed wide enough that a page is a small fraction of it: four upcoming,
// three past, one undated — the three buckets the sort distinguishes.
const EVENTS = [
  makeEvent('up1', { startsAt: '2026-10-04T20:00:00.000Z', tags: ['music'] }),
  makeEvent('up2', { startsAt: '2026-10-05T20:00:00.000Z', mode: 'inperson' }),
  makeEvent('up3', { startsAt: '2026-10-06T20:00:00.000Z', tags: ['music'] }),
  makeEvent('up4', { startsAt: '2026-10-07T20:00:00.000Z', mode: 'virtual' }),
  makeEvent('undated'),
  makeEvent('past1', { startsAt: '2026-09-20T20:00:00.000Z', tags: ['music'] }),
  makeEvent('past2', { startsAt: '2026-09-28T20:00:00.000Z' }),
  makeEvent('past3', { startsAt: '2026-10-02T20:00:00.000Z' }),
]

const NO_FILTERS: EventFilters = {}

// Versioned on purpose: a change to the feed score bumps it so the index
// rebuilds rather than serving stale scores (see FEED_KEY in store.ts).
const FEED_INDEX_KEY = 'venue:v1:events:by-start-instant:v1'

let store: typeof StoreModule
let fake: FakeRedis
// Event payload keys the page actually fetched, so "did not haul the index"
// is an assertion and not a claim.
let payloadReads: string[]

async function loadFixture() {
  await store.upsertEvents(EVENTS)
  await store.rebuildFeedIndex()
  payloadReads = []
}

function countPayloadReads(): number {
  return payloadReads.length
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
  // Declare the prefix index rebuilt (VEN-971). Both stamps, because the
  // refill leg waits on the clearing pass — without them `textIndexed` is
  // false for every page here and the text leg of narrowFeedCandidates is
  // never exercised: the q cases would pass through the widened scan path and
  // still assert the right events.
  await store.setMeta('textIndexCleared', '2')
  await store.setMeta('textIndexVersion', '2')
})

// The ordering every page has to reproduce, derived from the shared
// comparator rather than restated by hand.
function feedOrder(events: VenueEvent[] = EVENTS): string[] {
  return [...events]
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
  for (let guard = 0; guard < 20; guard++) {
    const nowMs = decodeCursor(cursor)?.nowMs ?? NOW
    const page = await store.loadFeedPage(filters, { cursor, limit }, nowMs)
    if (!page) throw new Error('expected the index path to serve this page')
    seen.push(...page.events.map((e) => e.rkey))
    if (!page.nextCursor) return seen
    cursor = page.nextCursor
  }
  throw new Error('pagination did not terminate')
}

describe('loadFeedPage (redis path)', () => {
  it('serves the first page in feed order', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(feedOrder().slice(0, 3))
    expect(page?.total).toBe(EVENTS.length)
    expect(page?.matched).toBe(EVENTS.length)
    expect(page?.nextCursor).not.toBeNull()
  })

  it('reads only the page it returns, not the whole index', async () => {
    await loadFixture()
    await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    // The window plus its extras sidecars — never a payload per indexed
    // event. This is the whole point of the feed-order index: before it, a
    // 24-event page read all 5,000 stored payloads to sort them.
    expect(countPayloadReads()).toBe(3)
  })

  it('pages through the whole feed without gaps or repeats', async () => {
    await loadFixture()
    expect(await walkAll(NO_FILTERS, 3)).toEqual(feedOrder())
  })

  it('matches the scan path page for page', async () => {
    await loadFixture()
    // Same slices the fallback produces, so a request landing on either path
    // cannot disagree.
    const scanOrder = feedOrder()
    for (const limit of [1, 2, 3, 5, 8, 100]) {
      expect(await walkAll(NO_FILTERS, limit)).toEqual(scanOrder)
    }
  })

  it('keeps paging stable across an equal-start-time run', async () => {
    // Every event shares one start, so the uri tiebreak is the only thing
    // ordering them — and the cursor has to resume inside that run.
    const tied = ['c', 'a', 'd', 'b', 'e'].map((k) =>
      makeEvent(k, { startsAt: '2026-10-10T20:00:00.000Z' }),
    )
    await store.upsertEvents(tied)
    await store.rebuildFeedIndex()
    expect(await walkAll(NO_FILTERS, 2)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('resumes inside the undated run, which all shares one score', async () => {
    const undated = ['u3', 'u1', 'u2'].map((k) => makeEvent(k))
    await store.upsertEvents([...EVENTS, ...undated])
    await store.rebuildFeedIndex()
    expect(await walkAll(NO_FILTERS, 2)).toEqual(
      feedOrder([...EVENTS, ...undated]),
    )
  })

  it('narrows by tag through the tag set', async () => {
    await loadFixture()
    const page = await store.loadFeedPage({ tag: 'music' }, { limit: 10 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(['up1', 'up3', 'past1'])
    expect(page?.matched).toBe(3)
    // total stays the global index size — it is the "N events aggregated"
    // headline, not the match count.
    expect(page?.total).toBe(EVENTS.length)
  })

  it('narrows by text through the prefix index', async () => {
    await store.upsertEvents([
      makeEvent('a', {
        name: 'Techno night',
        startsAt: '2026-10-04T20:00:00.000Z',
      }),
      makeEvent('b', {
        name: 'Jazz night',
        startsAt: '2026-10-05T20:00:00.000Z',
      }),
      makeEvent('c', {
        name: 'Techno matinee',
        startsAt: '2026-10-06T20:00:00.000Z',
      }),
    ])
    await store.rebuildFeedIndex()
    const page = await store.loadFeedPage({ q: 'techno' }, { limit: 10 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(['a', 'c'])
    expect(page?.matched).toBe(2)
  })

  it('answers a tag with no matches as an empty page', async () => {
    await loadFixture()
    // Unlike text search, the tag set has no full-scan fallback, so empty is
    // authoritative rather than a reason to hand the request back.
    const page = await store.loadFeedPage(
      { tag: 'nothing' },
      { limit: 10 },
      NOW,
    )
    expect(page?.events).toEqual([])
    expect(page?.matched).toBe(0)
    expect(page?.nextCursor).toBeNull()
  })

  it('offers the modes present in the index', async () => {
    await loadFixture()
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 1 }, NOW)
    expect(page?.modes).toEqual(['inperson', 'virtual'])
  })

  it('joins the extras sidecar onto the page', async () => {
    await loadFixture()
    const artists = [{ name: 'Kali Malone', order: 0 }]
    await store.upsertExtras(
      { did: EVENTS[0].did, rkey: EVENTS[0].rkey },
      artists,
    )
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 1 }, NOW)
    expect(page?.events[0].artists).toEqual(artists)
  })
})

describe('loadFeedPage declines only an index mid-backfill', () => {
  it('serves every payload-dependent filter instead of handing it back', async () => {
    await loadFixture()
    for (const filters of [
      { mode: 'inperson' },
      { artist: 'Kali Malone' },
      { location: 'Berlin' },
      { lat: 52.52, lng: 13.405 },
    ] satisfies EventFilters[]) {
      expect(
        await store.loadFeedPage(filters, { limit: 3 }, NOW),
        `${JSON.stringify(filters)} should be served from the indexes`,
      ).not.toBeNull()
    }
  })

  it('serves the filters that only look like they need a payload', async () => {
    await loadFixture()
    // 'all' is the pickers' clear sentinel and `city` is a display label the
    // geo filter carries — neither narrows anything, so neither forces a scan.
    for (const filters of [
      { mode: 'all' },
      { artist: 'all' },
      { location: 'all' },
      { city: 'Berlin' },
    ] satisfies EventFilters[]) {
      const page = await store.loadFeedPage(filters, { limit: 3 }, NOW)
      expect(page?.events.map((e) => e.rkey)).toEqual(feedOrder().slice(0, 3))
    }
  })

  it('narrows a query whose tokens outrun the prefix index, then re-checks it', async () => {
    await store.upsertEvents([
      makeEvent('long', {
        name: 'Extraordinarily loud',
        startsAt: '2026-10-04T20:00:00.000Z',
      }),
      makeEvent('near', {
        // Shares every prefix up to MAX_PREFIX ('extraordina'), so the
        // index cannot tell the two apart and the payload must.
        name: 'Extraordinarentwurf',
        startsAt: '2026-10-05T20:00:00.000Z',
      }),
    ])
    await store.rebuildFeedIndex()
    const page = await store.loadFeedPage(
      { q: 'extraordinarily' },
      { limit: 10 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['long'])
    // The truncated lookup over-matched; the window's re-check trimmed it,
    // and exhausting the candidates is what makes the count exact.
    expect(page?.matched).toBe(1)
    expect(page?.matchedExact).toBe(true)
  })

  it('answers a text query the prefix index cannot vouch for by walking the feed', async () => {
    await loadFixture()
    // An empty intersection means either no match or an event written before
    // the index existed. The streaming walk's payload re-check answers both
    // correctly, where the old path handed the request back to a full scan.
    const page = await store.loadFeedPage({ q: 'absent' }, { limit: 3 }, NOW)
    expect(page?.events).toEqual([])
    expect(page?.matched).toBe(0)
    expect(page?.matchedExact).toBe(true)
    expect(page?.nextCursor).toBeNull()
  })

  it('hands back pages until the feed index finishes backfilling', async () => {
    // Events indexed before the feed-order index existed: order key populated,
    // feed key empty.
    await store.upsertEvents(EVENTS)
    await fake.del(FEED_INDEX_KEY)
    expect(await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)).toBeNull()
    // ...and serves them once it has.
    expect(await store.rebuildFeedIndex()).toBe(EVENTS.length)
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(feedOrder().slice(0, 3))
  })
})

describe('feed index maintenance', () => {
  it('is written by the normal upsert path, with no rebuild needed', async () => {
    await store.upsertEvents(EVENTS)
    payloadReads = []
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(feedOrder().slice(0, 3))
    expect(countPayloadReads()).toBe(3)
  })

  it('is a no-op once whole, so a steady-state cron run costs nothing', async () => {
    await loadFixture()
    expect(await store.rebuildFeedIndex()).toBe(0)
    expect(countPayloadReads()).toBe(0)
  })

  it('drops an event from the feed index when it is deleted', async () => {
    await loadFixture()
    await store.deleteEvent(EVENTS[0].uri)
    const rest = EVENTS.filter((e) => e.uri !== EVENTS[0].uri)
    expect(await walkAll(NO_FILTERS, 3)).toEqual(feedOrder(rest))
  })

  it('drops aged-out events from the feed index when the store is trimmed', async () => {
    const old = makeEvent('ancient', { startsAt: '2020-01-01T20:00:00.000Z' })
    await store.upsertEvents([...EVENTS, old])
    await store.rebuildFeedIndex()
    await store.trimStore(NOW)
    // Trim went through removeIndexed, so the feed index no longer offers a
    // member whose payload is gone. 'undated' goes with it: retention is
    // orderScore, which falls back to createdAt when there is no start or end
    // time — and this fixture's createdAt is behind the ingest horizon. The
    // feed index has to follow whatever the store kept, which is the
    // assertion.
    const kept = await store.loadAllEvents()
    expect(kept.map((e) => e.rkey).sort()).toEqual(
      ['up1', 'up2', 'up3', 'up4', 'past1', 'past2', 'past3'].sort(),
    )
    expect(await walkAll(NO_FILTERS, 3)).toEqual(feedOrder(kept))
  })

  it('re-scores an event whose start time moved', async () => {
    await loadFixture()
    const moved = { ...EVENTS[0], startsAt: '2026-10-08T20:00:00.000Z' }
    await store.upsertEvents([moved])
    expect(await walkAll(NO_FILTERS, 3)).toEqual(
      feedOrder([...EVENTS.slice(1), moved]),
    )
  })

  it('moves an event that loses its start time to the undated tail', async () => {
    await loadFixture()
    const { startsAt: _dropped, ...rest } = EVENTS[0]
    const undated: VenueEvent = rest
    await store.upsertEvents([undated])
    const order = await walkAll(NO_FILTERS, 3)
    // Undated events sort last among the upcoming ones, so it lands after
    // every dated upcoming event and before the past bucket.
    expect(order).toEqual(feedOrder([...EVENTS.slice(1), undated]))
    expect(order.indexOf('up1')).toBeGreaterThan(order.indexOf('up4'))
  })
})

describe('loadFeedPage (memory path)', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', '')
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    delete g['__venue_events_redis_client__']
    store = await import('./store')
  })

  it('pages identically to the redis path', async () => {
    await store.upsertEvents(EVENTS)
    expect(await walkAll(NO_FILTERS, 3)).toEqual(feedOrder())
  })

  it('narrows, counts, and reports modes the same way', async () => {
    await store.upsertEvents(EVENTS)
    const page = await store.loadFeedPage({ tag: 'music' }, { limit: 10 }, NOW)
    expect(page?.events.map((e) => e.rkey)).toEqual(['up1', 'up3', 'past1'])
    expect(page?.matched).toBe(3)
    expect(page?.total).toBe(EVENTS.length)
    expect(page?.modes).toEqual(['inperson', 'virtual'])
  })

  it('serves payload-dependent filters, like the redis path', async () => {
    await store.upsertEvents(EVENTS)
    const page = await store.loadFeedPage(
      { mode: 'inperson' },
      { limit: 3 },
      NOW,
    )
    expect(page?.events.map((e) => e.rkey)).toEqual(['up2'])
    // The whole store is one Map here, so the count is never a floor.
    expect(page?.matched).toBe(1)
    expect(page?.matchedExact).toBe(true)
  })

  it('has no feed index to rebuild', async () => {
    await store.upsertEvents(EVENTS)
    expect(await store.rebuildFeedIndex()).toBe(0)
  })
})

describe('loadEventsByDids', () => {
  const OTHER = 'did:plc:other'

  function foreign(rkey: string): VenueEvent {
    return {
      ...makeEvent(rkey),
      uri: `at://${OTHER}/community.lexicon.calendar.event/${rkey}`,
      did: OTHER,
      startsAt: '2026-10-09T20:00:00.000Z',
    }
  }

  it('returns the events of every requested repo and nothing else', async () => {
    await store.upsertEvents([...EVENTS, foreign('f1'), foreign('f2')])
    const mine = await store.loadEventsByDids(['did:plc:test'])
    expect(mine.map((e) => e.rkey).sort()).toEqual(
      EVENTS.map((e) => e.rkey).sort(),
    )
    const both = await store.loadEventsByDids(['did:plc:test', OTHER])
    expect(both).toHaveLength(EVENTS.length + 2)
  })

  it('reads the order index once no matter how many repos are asked for', async () => {
    await store.upsertEvents([...EVENTS, foreign('f1')])
    const zRange = vi.spyOn(fake, 'zRange')
    await store.loadEventsByDids(['did:plc:test', OTHER, 'did:plc:third'])
    // One scan of the uri list for the whole set — the For You feed follows
    // many venues, and a read per did was a full round trip each.
    expect(zRange).toHaveBeenCalledTimes(1)
  })

  it('ignores blanks and duplicates, and reads nothing for an empty set', async () => {
    await store.upsertEvents(EVENTS)
    const zRange = vi.spyOn(fake, 'zRange')
    expect(await store.loadEventsByDids([])).toEqual([])
    expect(await store.loadEventsByDids(['  ', ''])).toEqual([])
    expect(zRange).not.toHaveBeenCalled()
    const deduped = await store.loadEventsByDids([
      'did:plc:test',
      ' did:plc:test ',
    ])
    expect(deduped).toHaveLength(EVENTS.length)
  })

  it('still answers the single-did form loadEventsByDid delegates to', async () => {
    await store.upsertEvents([...EVENTS, foreign('f1')])
    expect((await store.loadEventsByDid(OTHER)).map((e) => e.rkey)).toEqual([
      'f1',
    ])
  })
})

describe('rebuildFeedIndex converges', () => {
  it('prunes an order-index member whose payload is gone, instead of looping forever', async () => {
    await store.upsertEvents(EVENTS)
    // Simulate an interrupted removal: the payload key is gone but the order
    // index still lists it. Nothing can score such a member, so leaving it in
    // place would hold zCard(FEED) below zCard(ORDER) permanently — the cron
    // would re-haul the whole store every run and loadFeedPage would decline
    // every request for good.
    const orphan = EVENTS[0].uri
    await fake.del(`venue:v1:event:${orphan}`)
    await fake.del(FEED_INDEX_KEY)

    expect(await store.rebuildFeedIndex()).toBe(EVENTS.length - 1)
    // Converged: a second pass has nothing left to do...
    expect(await store.rebuildFeedIndex()).toBe(0)
    // ...because the dead member is out of the order index too.
    expect(await fake.zCard('venue:v1:events:by-start')).toBe(EVENTS.length - 1)
    // ...and the feed now serves, rather than declining.
    const rest = EVENTS.filter((e) => e.uri !== orphan)
    expect(await walkAll(NO_FILTERS, 3)).toEqual(feedOrder(rest))
  })

  it('leaves a healthy index alone', async () => {
    await loadFixture()
    expect(await store.rebuildFeedIndex()).toBe(0)
    expect(await fake.zCard('venue:v1:events:by-start')).toBe(EVENTS.length)
  })
})

describe('loadEventsByUris', () => {
  it('dedupes before the read, so overlapping candidate sets cost one slot', async () => {
    await store.upsertEvents(EVENTS)
    payloadReads = []
    const uri = EVENTS[0].uri
    // Callers union several candidate sets (activity entries, a bookmark's
    // collection variants) that legitimately overlap.
    const events = await store.loadEventsByUris([uri, uri, uri])
    expect(events.map((e) => e.rkey)).toEqual([EVENTS[0].rkey])
    expect(countPayloadReads()).toBe(1)
  })

  it('reads nothing for an empty or all-duplicate miss list', async () => {
    await store.upsertEvents(EVENTS)
    payloadReads = []
    expect(await store.loadEventsByUris([])).toEqual([])
    expect(countPayloadReads()).toBe(0)
  })
})

describe('loadFeedPage summary fields', () => {
  it('offers the modes even when the filters match nothing', async () => {
    await loadFixture()
    // An empty result is not an empty store. Returning no modes here would
    // hide the Mode picker for `?tag=zzz` while the same request plus
    // `&mode=inperson` takes the scan path and gets the full list — exactly
    // the path-dependence both paths now read from the store to avoid.
    const page = await store.loadFeedPage(
      { tag: 'nothing' },
      { limit: 10 },
      NOW,
    )
    expect(page?.events).toEqual([])
    expect(page?.matched).toBe(0)
    expect(page?.total).toBe(EVENTS.length)
    expect(page?.modes).toEqual(['inperson', 'virtual'])
  })

  it('reads the mode set for the first page only', async () => {
    await loadFixture()
    const first = await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    const sMembers = vi.spyOn(fake, 'sMembers')
    const nowMs = decodeCursor(first?.nextCursor ?? null)?.nowMs ?? NOW
    await store.loadFeedPage(
      NO_FILTERS,
      { cursor: first?.nextCursor, limit: 3 },
      nowMs,
    )
    // fetchEvents discards `modes` for cursor pages, so reading it per scroll
    // page would be a wasted round trip in a change about removing them.
    expect(sMembers).not.toHaveBeenCalled()
  })

  it('reports an empty store without claiming it matched anything', async () => {
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 10 }, NOW)
    expect(page).toEqual({
      events: [],
      nextCursor: null,
      matched: 0,
      matchedExact: true,
      total: 0,
      modes: [],
    })
  })
})

describe('loadFeedPage survives payloads vanishing mid-page', () => {
  it('still hands back a cursor when the whole window lost its payloads', async () => {
    await loadFixture()
    // Delete the payloads of the first page's window while leaving the index
    // intact — what an interrupted removal looks like to a reader.
    const order = feedOrder()
    const doomed = order.slice(0, 3)
    for (const rkey of doomed) {
      const ev = EVENTS.find((e) => e.rkey === rkey)
      if (ev) await fake.del(`venue:v1:event:${ev.uri}`)
    }
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 3 }, NOW)
    // The page is empty — there is nothing to render — but it must not be
    // terminal: deriving the cursor from the last hydrated event would end
    // the infinite scroll here with most of the feed still unreached.
    expect(page?.events).toEqual([])
    expect(page?.nextCursor).not.toBeNull()

    const nowMs = decodeCursor(page?.nextCursor ?? null)?.nowMs ?? NOW
    const next = await store.loadFeedPage(
      NO_FILTERS,
      { cursor: page?.nextCursor, limit: 3 },
      nowMs,
    )
    expect(next?.events.map((e) => e.rkey)).toEqual(order.slice(3, 6))
  })

  it('walks the rest of the feed past a hole without skipping a survivor', async () => {
    await loadFixture()
    const order = feedOrder()
    const hole = EVENTS.find((e) => e.rkey === order[1])
    if (hole) await fake.del(`venue:v1:event:${hole.uri}`)
    expect(await walkAll(NO_FILTERS, 2)).toEqual(
      order.filter((rkey) => rkey !== order[1]),
    )
  })
})

describe("the pickers' clear sentinel means the same thing on both paths", () => {
  it('serves the whole feed for tag=all, however the request is narrowed', async () => {
    await loadFixture()
    // cleanParam strips 'all' before either path sees it over HTTP, so this
    // pins the store's own entry points to the same reading rather than a
    // live bug: loadFeedPage and searchEvents must not disagree about what a
    // sentinel means, and nothing downstream would notice if they did.
    const viaIndex = await store.loadFeedPage(
      { tag: 'all' },
      { limit: 100 },
      NOW,
    )
    expect(viaIndex?.events.map((e) => e.rkey)).toEqual(feedOrder())

    const viaScan = await store.searchEvents({ tag: 'all', mode: 'inperson' })
    expect(viaScan.map((e) => e.rkey).sort()).toEqual(
      EVENTS.map((e) => e.rkey).sort(),
    )
  })

  it('still narrows by a real tag on the scan path', async () => {
    await loadFixture()
    const tagged = await store.searchEvents({ tag: 'music' })
    expect(tagged.map((e) => e.rkey).sort()).toEqual(['past1', 'up1', 'up3'])
  })
})

describe('rebuildFeedIndex is resumable and repairs the mode set', () => {
  it('skips members it already scored instead of re-reading them', async () => {
    await store.upsertEvents(EVENTS)
    // Half the index is already scored; a resumed run must pay a score check
    // for those and a payload read only for the rest, or a run cut short by
    // the cron budget would repeat its own prefix forever and never converge.
    const scored = await fake.zRangeByScore(FEED_INDEX_KEY, '-inf', '+inf')
    for (const uri of scored.slice(0, 4)) await fake.zRem(FEED_INDEX_KEY, uri)
    await fake.del('venue:v1:modes')
    payloadReads = []
    expect(await store.rebuildFeedIndex()).toBe(4)
    // A second pass has nothing left to score, and reads no payloads for it.
    payloadReads = []
    expect(await store.rebuildFeedIndex()).toBe(0)
    expect(countPayloadReads()).toBe(0)
  })

  it('rebuilds a lost mode set even when the feed index is whole', async () => {
    await loadFixture()
    // Ingestion will not repair this on its own: the rev-skip means an
    // unchanged repo's events are never re-upserted, so nothing re-asserts
    // their modes. The picker would stay empty indefinitely.
    await fake.del('venue:v1:modes')
    expect(await store.loadModes()).toEqual([])
    expect(await store.rebuildFeedIndex()).toBe(0)
    expect(await store.loadModes()).toEqual(['inperson', 'virtual'])
  })

  it('does not re-walk a store that genuinely has no moded events', async () => {
    const unmoded = EVENTS.map(({ mode: _mode, ...rest }) => rest)
    await store.upsertEvents(unmoded)
    await store.rebuildFeedIndex()
    expect(await store.loadModes()).toEqual([])
    // The marker records that a walk happened and found none, so the modes
    // probe is satisfied and the next run reads nothing.
    payloadReads = []
    expect(await store.rebuildFeedIndex()).toBe(0)
    expect(countPayloadReads()).toBe(0)
  })

  it('never offers the built marker as a selectable mode', async () => {
    const unmoded = EVENTS.map(({ mode: _mode, ...rest }) => rest)
    await store.upsertEvents(unmoded)
    await store.rebuildFeedIndex()
    const page = await store.loadFeedPage(NO_FILTERS, { limit: 1 }, NOW)
    expect(page?.modes).toEqual([])
  })

  it('still prunes dead order-index members while resuming', async () => {
    await store.upsertEvents(EVENTS)
    const orphan = EVENTS[0].uri
    await fake.del(`venue:v1:event:${orphan}`)
    await fake.zRem(FEED_INDEX_KEY, orphan)
    await store.rebuildFeedIndex()
    expect(await fake.zCard('venue:v1:events:by-start')).toBe(EVENTS.length - 1)
    expect(await store.rebuildFeedIndex()).toBe(0)
  })
})

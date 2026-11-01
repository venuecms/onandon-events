import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

const KALI = { name: 'Kali Malone', order: 0 }

function makeEvent(overrides: Partial<VenueEvent>): VenueEvent {
  const rkey = overrides.rkey ?? 'rk'
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
    rkey,
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

const berlin = makeEvent({
  rkey: 'berlin',
  name: 'Berlin Noise Night',
  locations: [{ locality: 'Berlin', country: 'DE' }],
  tags: ['drone'],
})

const stockholm = makeEvent({
  rkey: 'sthlm',
  name: 'Stockholm Show',
  locations: [{ locality: 'Stockholm', country: 'SE' }],
})

let store: typeof StoreModule

describe('searchEvents (redis path)', () => {
  let fake: FakeRedis

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', 'redis://fake')
    fake = new FakeRedis()
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    g['__venue_events_redis_client__'] = Promise.resolve(fake)
    store = await import('./store')
    // Declare the prefix index rebuilt, so these cases exercise the index
    // path. Ungated, every text read would take the scan fallback instead —
    // the same answers, but none of the narrowing under test (VEN-971).
    await store.setMeta('textIndexCleared', '2')
    await store.setMeta('textIndexVersion', '2')
  })

  it('matches token prefixes via the index and joins artists', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    await store.upsertExtras({ did: berlin.did, rkey: berlin.rkey }, [KALI])

    const hits = await store.searchEvents({ q: 'berl' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
    expect(hits[0].artists).toEqual([KALI])
    // Multi-token queries intersect: both tokens must prefix-match.
    expect(await store.searchEvents({ q: 'noise berlin' })).toHaveLength(1)
    expect(await store.searchEvents({ q: 'noise stockholm' })).toHaveLength(0)
  })

  it('serves prefix hits from the index without a full scan', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    const uris = await fake.sInter(['venue:v1:text:berl'])
    expect(uris).toEqual([berlin.uri])
  })

  it('drops stale index entries when an event is renamed', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent({ ...berlin, name: 'Techno Marathon' })
    expect(await fake.sInter(['venue:v1:text:noise'])).toEqual([])
    expect(await fake.sInter(['venue:v1:text:techno'])).toEqual([berlin.uri])
    // Unchanged tokens (locality) survive the rename.
    expect(await fake.sInter(['venue:v1:text:berlin'])).toEqual([berlin.uri])
  })

  it('removes index entries on delete and trim', async () => {
    await store.upsertEvent(berlin)
    await store.deleteEvent(berlin.uri)
    expect(await fake.sInter(['venue:v1:text:berlin'])).toEqual([])

    vi.stubEnv('REDIS_MAX_INDEXED', '1')
    vi.resetModules()
    const g = globalThis as Record<string, unknown>
    g['__venue_events_redis_client__'] = Promise.resolve(fake)
    store = await import('./store')
    // Stand the one-time text-index migration down: it clears the whole
    // prefix index on its first sweep, which would make the assertions below
    // pass for the wrong reason. What this case is about is capacity eviction
    // removing only the evicted event's entries.
    await store.setMeta('textIndexCleared', '2')
    await store.upsertEvent(makeEvent({ rkey: 'a', name: 'Alpha Fest' }))
    await store.upsertEvent(
      makeEvent({
        rkey: 'b',
        name: 'Beta Fest',
        createdAt: '2026-09-01T00:00:00.000Z',
      }),
    )
    // Pin the clock so the age-based pass is inert and only capacity trims.
    await store.trimStore(Date.parse('2026-09-15T00:00:00Z'))
    expect(await fake.sInter(['venue:v1:text:alpha'])).toEqual([])
    expect(await fake.sInter(['venue:v1:text:beta'])).toHaveLength(1)
  })

  it('age-trim re-scores an in-horizon event carrying a stale legacy score instead of evicting it', async () => {
    const NOW = Date.parse('2026-10-03T12:00:00Z')
    const festival = makeEvent({
      rkey: 'fest',
      name: 'Festival',
      startsAt: '2026-07-01T00:00:00Z',
      endsAt: '2026-12-01T00:00:00Z',
    })
    const bygone = makeEvent({
      rkey: 'bygone',
      name: 'Bygone',
      startsAt: '2025-06-01T00:00:00Z',
    })
    await store.upsertEvent(festival)
    await store.upsertEvent(bygone)
    // Simulate a pre-scoring-change deployment: zset score from startsAt.
    await fake.zAdd('venue:v1:events:by-start', {
      value: festival.uri,
      score: Date.parse('2026-07-01T00:00:00Z'),
    })
    await store.trimStore(NOW)
    const kept = await store.loadAllEvents()
    expect(kept.map((e) => e.name)).toEqual(['Festival'])
    // The survivor's score was healed to its event time, not left stale.
    expect(
      await fake.zRangeByScore(
        'venue:v1:events:by-start',
        Date.parse('2026-12-01T00:00:00Z'),
        Date.parse('2026-12-01T00:00:00Z'),
      ),
    ).toEqual([festival.uri])
  })

  it('falls back to a full scan for events that predate the index', async () => {
    // Simulate a pre-index deployment: event stored without prefix entries.
    await fake.set(`venue:v1:event:${berlin.uri}`, JSON.stringify(berlin))
    await fake.zAdd('venue:v1:events:by-start', {
      score: 1,
      value: berlin.uri,
    })
    const hits = await store.searchEvents({ q: 'berlin' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
  })

  it('verifies candidates when query tokens exceed the prefix cap', async () => {
    const long = makeEvent({ rkey: 'long', name: 'Gesamtkunstwerk Abend' })
    await store.upsertEvent(long)
    expect(await store.searchEvents({ q: 'gesamtkunstwerk' })).toHaveLength(1)
    // Same first 12 chars, different tail: index candidates survive, the
    // untruncated verification rejects them.
    expect(await store.searchEvents({ q: 'gesamtkunstwerx' })).toHaveLength(0)
  })

  it('long-token verification reads the merged event, not the raw record', async () => {
    // The record credits an artist whose name only matches past the prefix
    // cap; a sidecar then REPLACES the credit (mergeArtists). The verify
    // must run on the merged event — the haystack every other reader
    // matches — so the stale record credit stops matching here too.
    const credited = makeEvent({
      rkey: 'credited',
      name: 'Listening Session',
      artists: [{ name: 'Gesamtkunstwerker', order: 0 }],
    })
    await store.upsertEvent(credited)
    expect(await store.searchEvents({ q: 'gesamtkunstwerker' })).toHaveLength(1)
    await store.upsertExtras({ did: credited.did, rkey: credited.rkey }, [
      { name: 'Other Act', order: 0 },
    ])
    expect(await store.searchEvents({ q: 'gesamtkunstwerker' })).toHaveLength(0)
  })

  it('narrows by tag set when only a tag filter is given', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    const hits = await store.searchEvents({ tag: 'drone' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
  })
})

describe('facetCandidateEvents (redis path)', () => {
  let fake: FakeRedis

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', 'redis://fake')
    fake = new FakeRedis()
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    g['__venue_events_redis_client__'] = Promise.resolve(fake)
    store = await import('./store')
    // Declare the prefix index rebuilt, so these cases exercise the index
    // path. Ungated, every text read would take the scan fallback instead —
    // the same answers, but none of the narrowing under test (VEN-971).
    await store.setMeta('textIndexCleared', '2')
    await store.setMeta('textIndexVersion', '2')
  })

  it('narrows candidates through the prefix index and joins artists', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    await store.upsertExtras({ did: berlin.did, rkey: berlin.rkey }, [KALI])

    const hits = await store.facetCandidateEvents('berl', 10)
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
    expect(hits[0].artists).toEqual([KALI])
  })

  it('caps the candidate set', async () => {
    for (let i = 0; i < 5; i++) {
      await store.upsertEvent(
        makeEvent({ rkey: `b${i}`, name: `Berlin Show ${i}` }),
      )
    }
    expect(await store.facetCandidateEvents('berlin', 3)).toHaveLength(3)
    expect(await store.facetCandidateEvents('berlin', 10)).toHaveLength(5)
  })

  it('serves soonest-upcoming events as the browse slice when no query is given', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString()
    const far = new Date(Date.now() + 30 * 86_400_000).toISOString()
    await store.upsertEvent(
      makeEvent({ rkey: 'soon', name: 'Soon', startsAt: soon }),
    )
    await store.upsertEvent(
      makeEvent({ rkey: 'far', name: 'Far', startsAt: far }),
    )
    const hits = await store.facetCandidateEvents('', 1)
    expect(hits.map((e) => e.rkey)).toEqual(['soon'])
  })

  it('tops up the browse slice with recent past events when upcoming is short', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString()
    await store.upsertEvent(
      makeEvent({ rkey: 'soon', name: 'Soon', startsAt: soon }),
    )
    await store.upsertEvent(
      makeEvent({
        rkey: 'old',
        name: 'Old',
        startsAt: '2026-08-01T00:00:00.000Z',
      }),
    )
    await store.upsertEvent(
      makeEvent({
        rkey: 'recent',
        name: 'Recent',
        startsAt: '2026-09-25T00:00:00.000Z',
      }),
    )
    const hits = await store.facetCandidateEvents('', 2)
    expect(hits.map((e) => e.rkey).sort()).toEqual(['recent', 'soon'])
  })

  it('tops up from the far end of the index when nothing is upcoming', async () => {
    const early = makeEvent({
      rkey: 'early',
      name: 'Early',
      startsAt: '2026-08-01T00:00:00.000Z',
    })
    const late = makeEvent({
      rkey: 'late',
      name: 'Late',
      startsAt: '2026-09-01T00:00:00.000Z',
    })
    await store.upsertEvent(early)
    await store.upsertEvent(late)
    const hits = await store.facetCandidateEvents('', 1)
    expect(hits.map((e) => e.rkey)).toEqual(['late'])
  })

  it('serves the browse slice for queries that tokenize to nothing', async () => {
    await store.upsertEvent(berlin)
    // Punctuation-only input must not call sInter with zero keys.
    const hits = await store.facetCandidateEvents('!!!', 10)
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
  })

  it('self-heals pre-index events from the bounded browse slice, not a full scan', async () => {
    await fake.set(`venue:v1:event:${berlin.uri}`, JSON.stringify(berlin))
    await fake.zAdd('venue:v1:events:by-start', {
      score: 1,
      value: berlin.uri,
    })
    const hits = await store.facetCandidateEvents('berlin', 10)
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
    // A non-matching query still returns empty through the same path.
    expect(await store.facetCandidateEvents('zzz', 10)).toEqual([])
  })
})

describe('searchEvents (memory path)', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', '')
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    delete g['__venue_events_redis_client__']
    store = await import('./store')
  })

  it('matches the same prefix semantics as the redis path', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    await store.upsertExtras({ did: berlin.did, rkey: berlin.rkey }, [KALI])

    const hits = await store.searchEvents({ q: 'berl' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
    expect(hits[0].artists).toEqual([KALI])
    expect(await store.searchEvents({ q: 'rlin' })).toHaveLength(0)
    expect(await store.searchEvents({ q: '' })).toHaveLength(2)
  })
})

describe('didsWithEvents', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', 'redis://fake')
    const fake = new FakeRedis()
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    g['__venue_events_redis_client__'] = Promise.resolve(fake)
    store = await import('./store')
  })

  it('answers publisher existence from the order index URIs alone', async () => {
    const other = makeEvent({
      rkey: 'other',
      did: 'did:plc:other',
      uri: 'at://did:plc:other/community.lexicon.calendar.event/other',
    })
    await store.upsertEvent(berlin)
    await store.upsertEvent(other)
    expect(
      await store.didsWithEvents([
        'did:plc:test',
        'did:plc:other',
        'did:plc:nobody',
      ]),
    ).toEqual(new Set(['did:plc:test', 'did:plc:other']))
    // A DID that merely prefixes another must not match: the authority
    // segment is terminated by the slash.
    expect(await store.didsWithEvents(['did:plc:tes'])).toEqual(new Set())
    expect(await store.didsWithEvents([])).toEqual(new Set())
  })
})

describe('text index gating (VEN-971)', () => {
  let fake: FakeRedis

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', 'redis://fake')
    fake = new FakeRedis()
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
    g['__venue_events_redis_client__'] = Promise.resolve(fake)
    store = await import('./store')
  })

  it('ignores a half-refilled index rather than under-matching from it', async () => {
    // The state between the clearing pass and rebuildFeedIndex's refill: one
    // event's prefixes are back, another's are not. Consulting the index here
    // intersects non-empty, so the empty-set fallback would never fire and the
    // missing event would be dropped silently.
    await store.setMeta('textIndexCleared', '2')
    const noise = makeEvent({ rkey: 'n', name: 'Berlin Noise' })
    const drone = makeEvent({ rkey: 'd', name: 'Berlin Drone' })
    await store.upsertEvent(noise)
    await store.upsertEvent(drone)
    await fake.sRem('venue:v1:text:berlin', drone.uri)
    await fake.sRem('venue:v1:text:berl', drone.uri)

    expect(await store.searchEvents({ q: 'berlin' })).toHaveLength(2)

    // Once the rebuild is stamped the index is authoritative again — and now
    // under-matches, which is exactly why the gate exists.
    await store.setMeta('textIndexVersion', '2')
    expect(await store.searchEvents({ q: 'berlin' })).toHaveLength(1)
  })
})

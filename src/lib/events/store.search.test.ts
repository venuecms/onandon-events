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
  })

  it('matches token prefixes via the index and joins artists', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    await store.upsertExtras(berlin.uri, [KALI])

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
    await store.upsertEvent(makeEvent({ rkey: 'a', name: 'Alpha Fest' }))
    await store.upsertEvent(
      makeEvent({
        rkey: 'b',
        name: 'Beta Fest',
        createdAt: '2026-09-01T00:00:00.000Z',
      }),
    )
    await store.trimStore()
    expect(await fake.sInter(['venue:v1:text:alpha'])).toEqual([])
    expect(await fake.sInter(['venue:v1:text:beta'])).toHaveLength(1)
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

  it('narrows by tag set when only a tag filter is given', async () => {
    await store.upsertEvent(berlin)
    await store.upsertEvent(stockholm)
    const hits = await store.searchEvents({ tag: 'drone' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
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
    await store.upsertExtras(berlin.uri, [KALI])

    const hits = await store.searchEvents({ q: 'berl' })
    expect(hits.map((e) => e.rkey)).toEqual(['berlin'])
    expect(hits[0].artists).toEqual([KALI])
    expect(await store.searchEvents({ q: 'rlin' })).toHaveLength(0)
    expect(await store.searchEvents({ q: '' })).toHaveLength(2)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

const EVENT_URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'
const EVENT_KEY = `venue:v1:event:${EVENT_URI}`
const KALI = { name: 'Kali Malone', order: 0 }

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: EVENT_URI,
    did: 'did:plc:test',
    rkey: 'rk1',
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

let store: typeof StoreModule
let fake: FakeRedis

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('REDIS_URL', 'redis://fake')
  fake = new FakeRedis()
  const g = globalThis as Record<string, unknown>
  delete g['__venue_events_memory_store__']
  g['__venue_events_redis_client__'] = Promise.resolve(fake)
  // Import after env + client injection so the module binds to the fake client.
  store = await import('./store')
})

describe('extras sidecar merge (redis path)', () => {
  it('joins artists whether extras land before or after the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    let events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])

    await store.deleteEvent(EVENT_URI)
    await store.upsertExtras(EVENT_URI, [KALI])
    await store.upsertEvent(makeEvent())
    events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('never denormalizes artists into the stored event record', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    // The event record on disk stays pure — artists only exist in the sidecar
    // and are recombined at read time. This is what makes the two write paths
    // race-free.
    const raw = fake.rawGet(EVENT_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).artists).toBeUndefined()

    const events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('keeps artists when event and extras are written concurrently', async () => {
    // Regression: the old write-time merge did a read-modify-write on the event
    // key from both upsertEvent and upsertExtras, so interleaved replay writes
    // dropped the sidecar. Disjoint keys make either interleaving safe.
    await Promise.all([
      store.upsertEvent(makeEvent()),
      store.upsertExtras(EVENT_URI, [KALI]),
    ])
    let events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])

    await store.deleteEvent(EVENT_URI)
    await Promise.all([
      store.upsertExtras(EVENT_URI, [KALI]),
      store.upsertEvent(makeEvent()),
    ])
    events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('re-upserting the event preserves the sidecar artists', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    await store.upsertEvent(makeEvent({ name: 'Renamed' }))
    const events = await store.loadAllEvents()
    expect(events[0].name).toBe('Renamed')
    expect(events[0].artists).toEqual([KALI])
  })

  it('deleting extras drops artists but keeps the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    await store.deleteExtras(EVENT_URI)
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toBeUndefined()
  })

  it('deleting the event clears its stashed extras', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    await store.deleteEvent(EVENT_URI)
    await store.upsertEvent(makeEvent())
    const events = await store.loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('joins artists on tag-filtered loads too', async () => {
    await store.upsertEvent(makeEvent({ tags: ['drone'] }))
    await store.upsertExtras(EVENT_URI, [KALI])
    const events = await store.loadEventsByTag('drone')
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([KALI])
  })
})

describe('legacy payloads and point lookups (redis path)', () => {
  it('tolerates stored events that predate the tags field', async () => {
    const legacy = makeEvent() as Partial<VenueEvent>
    delete legacy.tags
    await fake.set(EVENT_KEY, JSON.stringify(legacy))
    await fake.zAdd('venue:v1:events:by-start', {
      score: 1,
      value: EVENT_URI,
    })

    // Update and delete both read the existing payload back; neither may
    // throw on the missing array.
    await expect(
      store.upsertEvent(makeEvent({ tags: ['drone'] })),
    ).resolves.toBeUndefined()
    await expect(store.deleteEvent(EVENT_URI)).resolves.toBeUndefined()
  })

  it('counts events without loading them', async () => {
    expect(await store.countEvents()).toBe(0)
    await store.upsertEvent(makeEvent())
    expect(await store.countEvents()).toBe(1)
  })

  it('loads a single event by candidate URIs with extras joined', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_URI, [KALI])
    const miss = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    const found = await store.loadEventByUris([miss, EVENT_URI])
    expect(found?.uri).toBe(EVENT_URI)
    expect(found?.artists).toEqual([KALI])
    expect(await store.loadEventByUris([miss])).toBeNull()
  })
})

describe('known repos and sync stamps (redis path)', () => {
  it('round-trips repo sync times through the hash', async () => {
    await store.markRepoSynced('did:plc:a', 1111)
    await store.markRepoSynced('did:plc:b', 2222)
    expect(await store.getRepoSyncTimes()).toEqual({
      'did:plc:a': 1111,
      'did:plc:b': 2222,
    })
  })

  it('addKnownRepos registers a batch in one variadic SADD', async () => {
    await store.addKnownRepos(['did:plc:a', 'did:plc:b', ' ', 'did:plc:a'])
    expect((await store.getKnownRepos()).sort()).toEqual([
      'did:plc:a',
      'did:plc:b',
    ])
  })
})

describe('per-did event lookup (redis path)', () => {
  it('narrows by uri prefix without loading other repos', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(
      makeEvent({
        uri: 'at://did:plc:other/community.lexicon.calendar.event/rk2',
        did: 'did:plc:other',
        rkey: 'rk2',
        name: 'Other venue',
      }),
    )
    await store.upsertExtras(EVENT_URI, [KALI])
    const events = await store.loadEventsByDid('did:plc:test')
    expect(events.map((e) => e.uri)).toEqual([EVENT_URI])
    // Extras join still applies on the narrowed path.
    expect(events[0].artists).toEqual([KALI])
    expect(await store.loadEventsByDid('did:plc:nobody')).toEqual([])
    expect(await store.loadEventsByDid('  ')).toEqual([])
  })
})

describe('venue presence mirror (redis path)', () => {
  it('writes, reads, and deletes the per-did hash field', async () => {
    await store.setVenuePresence('did:plc:test', '{"name":"OHM"}')
    expect(await store.getVenuePresence('did:plc:test')).toBe('{"name":"OHM"}')
    await store.deleteVenuePresence('did:plc:test')
    expect(await store.getVenuePresence('did:plc:test')).toBeNull()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addKnownRepo,
  deleteEvent,
  deleteExtras,
  getKnownRepos,
  getRepoState,
  getVenuePresence,
  loadAllEvents,
  loadEventsByDid,
  loadEventsByTag,
  setEventCid,
  setRepoState,
  setVenuePresence,
  trimStore,
  upsertEvent,
  upsertEvents,
  upsertExtras,
} from './store'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

const EVENT_URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'
const EVENT_TARGET = { did: 'did:plc:test', rkey: 'rk1' }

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

beforeEach(() => {
  // Reset the module's globalThis-backed memory store between tests.
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('extras sidecar merge (memory store)', () => {
  it('embeds artists when extras arrive after the event', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    const events = await loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('embeds artists when extras arrive before the event', async () => {
    await upsertExtras(EVENT_TARGET, [{ name: 'Ellen Arkbro', order: 0 }])
    await upsertEvent(makeEvent())
    const events = await loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Ellen Arkbro', order: 0 }])
  })

  it('extras alone do not create an event', async () => {
    await upsertExtras(EVENT_TARGET, [{ name: 'Nobody', order: 0 }])
    expect(await loadAllEvents()).toEqual([])
  })

  it('deleting extras removes artists from the event', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await deleteExtras(EVENT_TARGET)
    const events = await loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('deleting the event clears stashed extras', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await deleteEvent(EVENT_URI)
    await upsertEvent(makeEvent())
    const events = await loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('joins extras to an event in any collection via (did, rkey)', async () => {
    // The sidecar record carries no collection, so its key must not either
    // (VEN-847): an event on the same rkey in a non-primary collection still
    // picks the artists up.
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await upsertEvent(
      makeEvent({
        uri: 'at://did:plc:test/events.smokesignal.calendar.event/rk1',
      }),
    )
    const events = await loadAllEvents()
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('keeps the shared extras while a same-(did, rkey) twin survives', async () => {
    const twinUri = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    await upsertEvent(makeEvent())
    await upsertEvent(makeEvent({ uri: twinUri }))
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await deleteEvent(twinUri)
    const events = await loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('re-upserting the event keeps embedded artists', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await upsertEvent(makeEvent({ name: 'Renamed' }))
    const events = await loadAllEvents()
    expect(events[0].name).toBe('Renamed')
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })
})

describe('trimStore age eviction (memory store)', () => {
  const NOW = Date.parse('2026-10-03T12:00:00Z')

  function eventAt(rkey: string, overrides: Partial<VenueEvent>): VenueEvent {
    return makeEvent({
      ...overrides,
      rkey,
      uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    })
  }

  it('evicts events that have aged past the ingest horizon, with their extras', async () => {
    await upsertEvent(
      eventAt('old', { name: 'Old', startsAt: '2025-06-01T00:00:00Z' }),
    )
    await upsertExtras({ did: 'did:plc:test', rkey: 'old' }, [
      { name: 'Old Act', order: 0 },
    ])
    await upsertEvent(
      eventAt('fresh', { name: 'Fresh', startsAt: '2026-09-20T00:00:00Z' }),
    )
    await trimStore(NOW)
    const events = await loadAllEvents()
    expect(events.map((e) => e.name)).toEqual(['Fresh'])
    // Re-upserting the old event must not resurrect its trimmed extras.
    await upsertEvent(
      eventAt('old', { name: 'Old', startsAt: '2025-06-01T00:00:00Z' }),
    )
    const after = await loadAllEvents()
    expect(after.find((e) => e.name === 'Old')?.artists).toBeUndefined()
  })

  it('keeps a long-running event alive on its endsAt even with an old startsAt', async () => {
    await upsertEvent(
      eventAt('festival', {
        name: 'Festival',
        startsAt: '2026-06-01T00:00:00Z',
        endsAt: '2026-12-01T00:00:00Z',
      }),
    )
    await trimStore(NOW)
    expect((await loadAllEvents()).map((e) => e.name)).toEqual(['Festival'])
  })
})

describe('trimStore capacity eviction (memory store)', () => {
  // The memory path mirrors the redis victim policy (VEN-971): past events
  // first, oldest first, then the furthest-future tail — so the events nearest
  // to now, which every feed page leads with, are the last to go. Untested,
  // this ordering can silently invert against a green suite, because the
  // redis-path cases exercise a completely separate code path.
  const NOW = Date.parse('2026-10-03T12:00:00Z')

  function at(rkey: string, startsAt: string): VenueEvent {
    return makeEvent({
      rkey,
      name: rkey,
      startsAt,
      uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    })
  }

  // The cap is read at module load, so it has to be stubbed before the import.
  async function storeWithCap(cap: string): Promise<typeof StoreModule> {
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', cap)
    delete (globalThis as Record<string, unknown>)[
      '__venue_events_memory_store__'
    ]
    return import('./store')
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('gives up an already-past event before any upcoming one', async () => {
    // Needs two victims from three events, which is what separates this from
    // the old policy: taking the two lowest scores outright would evict the
    // past one *and* the soonest, keeping 2027. Past first, then the furthest
    // future, leaves the event nearest to now.
    const store = await storeWithCap('1')
    await store.upsertEvents([
      at('soon', '2026-10-04T00:00:00Z'),
      at('far', '2027-06-01T00:00:00Z'),
      // In horizon (inside 30 days) but already behind NOW.
      at('past', '2026-09-28T00:00:00Z'),
    ])

    await store.trimStore(NOW)

    expect((await store.loadAllEvents()).map((e) => e.name)).toEqual(['soon'])
  })

  it('gives up the furthest-future event before the soonest', async () => {
    const store = await storeWithCap('2')
    await store.upsertEvents([
      at('soon', '2026-10-04T00:00:00Z'),
      at('mid', '2026-10-20T00:00:00Z'),
      at('far', '2027-06-01T00:00:00Z'),
    ])

    await store.trimStore(NOW)

    expect((await store.loadAllEvents()).map((e) => e.name).sort()).toEqual([
      'mid',
      'soon',
    ])
  })

  it('drops a capacity-evicted repo rev, so the walk re-ingests it', async () => {
    // Unlike age eviction, these are events a repo walk would re-ingest, so a
    // surviving rev would claim coverage the index no longer has.
    const store = await storeWithCap('1')
    await store.setRepoState('did:plc:test', {
      pds: 'https://pds.example.com',
      rev: 'rev-1',
    })
    await store.upsertEvents([
      at('soon', '2026-10-04T00:00:00Z'),
      at('far', '2027-06-01T00:00:00Z'),
    ])

    await store.trimStore(NOW)

    const state = await store.getRepoState('did:plc:test')
    expect(state.rev).toBeUndefined()
    // The resolved endpoint stays: nothing about an eviction says it moved.
    expect(state.pds).toBe('https://pds.example.com')
  })
})

describe('known repo registry (memory store)', () => {
  it('stores unique repo DIDs and ignores blanks', async () => {
    await addKnownRepo('did:plc:a')
    await addKnownRepo('did:plc:a')
    await addKnownRepo('  did:plc:b  ')
    await addKnownRepo('   ')
    const repos = await getKnownRepos()
    expect(repos.sort()).toEqual(['did:plc:a', 'did:plc:b'])
  })
})

describe('venue presence mirror (memory store)', () => {
  it('round-trips the serialized record per did and overwrites on re-claim', async () => {
    expect(await getVenuePresence('did:plc:venue')).toBeNull()
    await setVenuePresence('did:plc:venue', '{"name":"OHM"}')
    await setVenuePresence('did:plc:other', '{"name":"Tresor"}')
    expect(await getVenuePresence('did:plc:venue')).toBe('{"name":"OHM"}')
    await setVenuePresence('did:plc:venue', '{"name":"OHM Berlin"}')
    expect(await getVenuePresence('did:plc:venue')).toBe(
      '{"name":"OHM Berlin"}',
    )
    expect(await getVenuePresence('did:plc:other')).toBe('{"name":"Tresor"}')
  })

  it('ignores blank dids instead of writing junk keys', async () => {
    await setVenuePresence('   ', '{"name":"X"}')
    expect(await getVenuePresence('   ')).toBeNull()
  })
})

describe('per-did event lookup (memory store)', () => {
  it('returns only the did’s events with extras joined', async () => {
    await upsertEvent(makeEvent())
    await upsertEvent(
      makeEvent({
        uri: 'at://did:plc:other/community.lexicon.calendar.event/rk2',
        did: 'did:plc:other',
        rkey: 'rk2',
      }),
    )
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    const events = await loadEventsByDid('did:plc:test')
    expect(events.map((e) => e.uri)).toEqual([EVENT_URI])
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
    expect(await loadEventsByDid('did:plc:nobody')).toEqual([])
  })
})

describe('setEventCid (memory store)', () => {
  it('patches a missing cid onto the stored event', async () => {
    await upsertEvent(makeEvent())
    await setEventCid(EVENT_URI, 'bafyrecovered')
    const events = await loadAllEvents()
    expect(events[0].cid).toBe('bafyrecovered')
  })

  it('never overwrites an existing cid', async () => {
    await upsertEvent(makeEvent({ cid: 'bafyoriginal' }))
    await setEventCid(EVENT_URI, 'bafyother')
    const events = await loadAllEvents()
    expect(events[0].cid).toBe('bafyoriginal')
  })

  it('is a no-op for an unknown uri', async () => {
    await setEventCid('at://did:plc:nobody/c/x', 'bafy')
    expect(await loadAllEvents()).toEqual([])
  })

  it('does not bake the joined artists sidecar into the stored record', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_TARGET, [{ name: 'Kali Malone', order: 0 }])
    await setEventCid(EVENT_URI, 'bafyrecovered')
    // Deleting the sidecar must remove the artists from the read view; if
    // setEventCid had persisted the joined object they would survive here.
    await deleteExtras(EVENT_TARGET)
    const events = await loadAllEvents()
    expect(events[0].cid).toBe('bafyrecovered')
    expect(events[0].artists ?? []).toEqual([])
  })
})

describe('upsertEvents (memory store)', () => {
  it('upserts a batch and keeps the tag index consistent', async () => {
    const other = 'at://did:plc:test/community.lexicon.calendar.event/rk2'
    await upsertEvents([
      makeEvent({ tags: ['techno'] }),
      makeEvent({ uri: other, rkey: 'rk2', name: 'Second' }),
    ])
    expect((await loadAllEvents()).map((e) => e.name).sort()).toEqual([
      'Event',
      'Second',
    ])
    await upsertEvents([makeEvent({ tags: ['ambient'] })])
    expect(await loadEventsByTag('techno')).toHaveLength(0)
    expect((await loadEventsByTag('ambient')).map((e) => e.uri)).toEqual([
      EVENT_URI,
    ])
  })
})

describe('repo state cache (memory store)', () => {
  it('round-trips pds and rev and returns {} for unknown repos', async () => {
    expect(await getRepoState('did:plc:test')).toEqual({})
    await setRepoState('did:plc:test', { pds: 'https://pds.example.com' })
    expect(await getRepoState('did:plc:test')).toEqual({
      pds: 'https://pds.example.com',
    })
  })
})

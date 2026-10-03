import { beforeEach, describe, expect, it } from 'vitest'
import {
  addKnownRepo,
  deleteEvent,
  deleteExtras,
  getKnownRepos,
  loadAllEvents,
  upsertEvent,
  upsertExtras,
} from './store'
import type { VenueEvent } from './types'

const EVENT_URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'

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
    await upsertExtras(EVENT_URI, [{ name: 'Kali Malone', order: 0 }])
    const events = await loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('embeds artists when extras arrive before the event', async () => {
    await upsertExtras(EVENT_URI, [{ name: 'Ellen Arkbro', order: 0 }])
    await upsertEvent(makeEvent())
    const events = await loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Ellen Arkbro', order: 0 }])
  })

  it('extras alone do not create an event', async () => {
    await upsertExtras(EVENT_URI, [{ name: 'Nobody', order: 0 }])
    expect(await loadAllEvents()).toEqual([])
  })

  it('deleting extras removes artists from the event', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_URI, [{ name: 'Kali Malone', order: 0 }])
    await deleteExtras(EVENT_URI)
    const events = await loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('deleting the event clears stashed extras', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_URI, [{ name: 'Kali Malone', order: 0 }])
    await deleteEvent(EVENT_URI)
    await upsertEvent(makeEvent())
    const events = await loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('re-upserting the event keeps embedded artists', async () => {
    await upsertEvent(makeEvent())
    await upsertExtras(EVENT_URI, [{ name: 'Kali Malone', order: 0 }])
    await upsertEvent(makeEvent({ name: 'Renamed' }))
    const events = await loadAllEvents()
    expect(events[0].name).toBe('Renamed')
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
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

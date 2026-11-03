import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '#/test/event'
import { usePgStore } from '#/test/store-fixture'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

// The store's own entry points, over a real database (PGlite). The SQL each
// of them hands off to is covered statement by statement in db/reads.test.ts
// and db/writes.test.ts; what is asserted here is the contract store.ts puts
// on top of it — tag normalization, the sidecar's read-time overlay, trim
// retention, and the trimmed-key rules the state writers share.
//
// Before VEN-980 this suite drove the same assertions through the redis leg's
// in-memory twin. There is one store now, so the fixtures live in it.

// The clock the fixtures are dated against, pinned so the serving horizon
// holds still (see usePgStore).
const NOW = Date.parse('2026-10-03T12:00:00Z')

let store: typeof StoreModule

const EVENT_URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'
const EVENT_TARGET = { did: 'did:plc:test', rkey: 'rk1' }

// Undated by default, so the record's createdAt is what the retention clock
// reads (see eventTimeMs) — dated inside the pinned horizon, since every read
// imposes it.
function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return makeTestEvent('did:plc:test', 'rk1', {
    name: 'Event',
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  })
}

usePgStore({ nowMs: NOW })

beforeEach(async () => {
  store = await import('./store')
})

describe('extras sidecar merge', () => {
  it('embeds artists when extras arrive after the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('embeds artists when extras arrive before the event', async () => {
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Ellen Arkbro', order: 0 }],
    })
    await store.upsertEvent(makeEvent())
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Ellen Arkbro', order: 0 }])
  })

  it('extras alone do not create an event', async () => {
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Nobody', order: 0 }],
    })
    expect(await store.loadAllEvents()).toEqual([])
  })

  it('deleting extras removes artists from the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.deleteExtras(EVENT_TARGET)
    const events = await store.loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('an emptied sidecar is a delete, not an empty credit list', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.upsertExtras(EVENT_TARGET, { artists: [] })
    expect((await store.loadAllEvents())[0].artists).toBeUndefined()
  })

  it('serves the venue name the sidecar carries, in either arrival order', async () => {
    // VEN-1027: for an event published through the shared VenueCMS identity
    // this is the only thing that names the venue, and the sidecar and the
    // event land in either order.
    await store.upsertExtras(EVENT_TARGET, { artists: [], venueName: 'FRIM' })
    await store.upsertEvent(makeEvent())
    expect((await store.loadAllEvents())[0].venueName).toBe('FRIM')
    await store.upsertExtras(EVENT_TARGET, {
      artists: [],
      venueName: 'Fylkingen',
    })
    expect((await store.loadAllEvents())[0].venueName).toBe('Fylkingen')
  })

  it('keeps a sidecar that names a venue but credits nobody', async () => {
    // The emptiness rule is about the whole sidecar: an event with no lineup
    // still belongs to a venue, and judging it on the artists alone deleted
    // the row and with it the name.
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, { artists: [], venueName: 'FRIM' })
    const events = await store.loadAllEvents()
    expect(events[0].venueName).toBe('FRIM')
    expect(events[0].artists).toBeUndefined()
  })

  it('a cleared venue name stops being served', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
      venueName: 'FRIM',
    })
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    const events = await store.loadAllEvents()
    expect(events[0].venueName).toBeUndefined()
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('finds an event by the venue name only its sidecar carries', async () => {
    // The calendar record has no venue field, so without the sidecar in the
    // haystack a venue cannot find its own events by name.
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, { artists: [], venueName: 'FRIM' })
    const found = await store.searchEvents({ q: 'frim' })
    expect(found.map((e) => e.uri)).toEqual([EVENT_URI])
  })

  it('deleting the event clears stashed extras', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.deleteEvent(EVENT_URI)
    await store.upsertEvent(makeEvent())
    const events = await store.loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('joins extras to an event in any collection via (did, rkey)', async () => {
    // The sidecar record carries no collection, so its key must not either
    // (VEN-847): an event on the same rkey in a non-primary collection still
    // picks the artists up.
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.upsertEvent(
      makeEvent({
        uri: 'at://did:plc:test/events.smokesignal.calendar.event/rk1',
      }),
    )
    const events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('keeps the shared extras while a same-(did, rkey) twin survives', async () => {
    const twinUri = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(makeEvent({ uri: twinUri }))
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.deleteEvent(twinUri)
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })

  it('re-upserting the event keeps embedded artists', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.upsertEvent(makeEvent({ name: 'Renamed' }))
    const events = await store.loadAllEvents()
    expect(events[0].name).toBe('Renamed')
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
  })
})

describe('trimStore age eviction', () => {
  function eventAt(rkey: string, overrides: Partial<VenueEvent>): VenueEvent {
    return makeEvent({
      ...overrides,
      rkey,
      uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    })
  }

  it('evicts events that have aged past the ingest horizon, with their extras', async () => {
    await store.upsertEvent(
      eventAt('old', { name: 'Old', startsAt: '2025-06-01T00:00:00Z' }),
    )
    await store.upsertExtras(
      { did: 'did:plc:test', rkey: 'old' },
      { artists: [{ name: 'Old Act', order: 0 }] },
    )
    await store.upsertEvent(
      eventAt('fresh', { name: 'Fresh', startsAt: '2026-09-20T00:00:00Z' }),
    )
    await store.trimStore(NOW)
    const events = await store.loadAllEvents()
    expect(events.map((e) => e.name)).toEqual(['Fresh'])
    // Re-upserting the old event must not resurrect its trimmed extras.
    await store.upsertEvent(
      eventAt('old', { name: 'Old', startsAt: '2025-06-01T00:00:00Z' }),
    )
    const after = await store.loadAllEvents()
    expect(after.find((e) => e.name === 'Old')?.artists).toBeUndefined()
  })

  it('keeps a long-running event alive on its endsAt even with an old startsAt', async () => {
    await store.upsertEvent(
      eventAt('festival', {
        name: 'Festival',
        startsAt: '2026-06-01T00:00:00Z',
        endsAt: '2026-12-01T00:00:00Z',
      }),
    )
    await store.trimStore(NOW)
    expect((await store.loadAllEvents()).map((e) => e.name)).toEqual([
      'Festival',
    ])
  })

  it('keeps every in-horizon event, however many there are', async () => {
    // The count cap the redis keyspace defended itself with is gone
    // (VEN-980): Postgres has no memory ceiling, and a capacity pass that
    // evicted live, in-horizon events is exactly the VEN-971 report. The
    // horizon is the only bound now.
    await store.upsertEvents(
      Array.from({ length: 40 }, (_, i) =>
        eventAt(`rk${i}`, {
          name: `E${i}`,
          startsAt: '2026-10-04T00:00:00Z',
        }),
      ),
    )
    await store.trimStore(NOW)
    expect(await store.countEvents()).toBe(40)
    // And no repo rev was invalidated, because nothing live was given up.
    await store.setRepoState('did:plc:test', { pds: 'https://p', rev: 'r1' })
    await store.trimStore(NOW)
    expect(await store.getRepoState('did:plc:test')).toEqual({
      pds: 'https://p',
      rev: 'r1',
    })
  })
})

describe('known repo registry', () => {
  it('stores unique repo DIDs and ignores blanks', async () => {
    await store.addKnownRepo('did:plc:a')
    await store.addKnownRepo('did:plc:a')
    await store.addKnownRepo('  did:plc:b  ')
    await store.addKnownRepo('   ')
    const repos = await store.getKnownRepos()
    expect(repos.sort()).toEqual(['did:plc:a', 'did:plc:b'])
  })
})

describe('venue presence mirror', () => {
  it('round-trips the serialized record per did and overwrites on re-claim', async () => {
    expect(await store.getVenuePresence('did:plc:venue')).toBeNull()
    await store.setVenuePresence('did:plc:venue', '{"name":"OHM"}')
    await store.setVenuePresence('did:plc:other', '{"name":"Tresor"}')
    expect(await store.getVenuePresence('did:plc:venue')).toBe('{"name":"OHM"}')
    await store.setVenuePresence('did:plc:venue', '{"name":"OHM Berlin"}')
    expect(await store.getVenuePresence('did:plc:venue')).toBe(
      '{"name":"OHM Berlin"}',
    )
    expect(await store.getVenuePresence('did:plc:other')).toBe(
      '{"name":"Tresor"}',
    )
  })

  it('ignores blank dids instead of writing junk rows', async () => {
    await store.setVenuePresence('   ', '{"name":"X"}')
    expect(await store.getVenuePresence('   ')).toBeNull()
  })

  it('a repo delete un-claims the page', async () => {
    await store.setVenuePresence('did:plc:venue', '{"name":"OHM"}')
    await store.deleteVenuePresence('did:plc:venue')
    expect(await store.getVenuePresence('did:plc:venue')).toBeNull()
  })
})

describe('per-did event lookup', () => {
  it('returns only the did’s events with extras joined', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(
      makeEvent({
        uri: 'at://did:plc:other/community.lexicon.calendar.event/rk2',
        did: 'did:plc:other',
        rkey: 'rk2',
      }),
    )
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    const events = await store.loadEventsByDid('did:plc:test')
    expect(events.map((e) => e.uri)).toEqual([EVENT_URI])
    expect(events[0].artists).toEqual([{ name: 'Kali Malone', order: 0 }])
    expect(await store.loadEventsByDid('did:plc:nobody')).toEqual([])
  })

  it('didsWithEvents answers existence for the asked set only', async () => {
    await store.upsertEvent(makeEvent())
    const found = await store.didsWithEvents(['did:plc:test', 'did:plc:nobody'])
    expect([...found]).toEqual(['did:plc:test'])
  })
})

describe('setEventCid', () => {
  it('patches a missing cid onto the stored event', async () => {
    await store.upsertEvent(makeEvent())
    await store.setEventCid(EVENT_URI, 'bafyrecovered')
    const events = await store.loadAllEvents()
    expect(events[0].cid).toBeUndefined()
    // The recovered copy is a sidecar column, surfaced by the point lookup
    // the RSVP path (the only cid consumer) uses.
    expect((await store.loadEventByUris([EVENT_URI]))?.cid).toBe(
      'bafyrecovered',
    )
  })

  it('never overwrites an existing cid', async () => {
    await store.upsertEvent(makeEvent({ cid: 'bafyoriginal' }))
    await store.setEventCid(EVENT_URI, 'bafyother')
    expect((await store.loadEventByUris([EVENT_URI]))?.cid).toBe('bafyoriginal')
  })

  it('is a no-op for an unknown uri', async () => {
    await store.setEventCid('at://did:plc:nobody/c/x', 'bafy')
    expect(await store.loadAllEvents()).toEqual([])
  })

  it('does not bake the joined artists sidecar into the stored record', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, {
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    await store.setEventCid(EVENT_URI, 'bafyrecovered')
    // Deleting the sidecar must remove the artists from the read view; if
    // setEventCid had persisted the joined object they would survive here.
    await store.deleteExtras(EVENT_TARGET)
    const found = await store.loadEventByUris([EVENT_URI])
    expect(found?.cid).toBe('bafyrecovered')
    expect(found?.artists ?? []).toEqual([])
  })
})

describe('upsertEvents', () => {
  it('upserts a batch and keeps the tag index consistent', async () => {
    const other = 'at://did:plc:test/community.lexicon.calendar.event/rk2'
    await store.upsertEvents([
      makeEvent({ tags: ['techno'] }),
      makeEvent({ uri: other, rkey: 'rk2', name: 'Second' }),
    ])
    expect((await store.loadAllEvents()).map((e) => e.name).sort()).toEqual([
      'Event',
      'Second',
    ])
    await store.upsertEvents([makeEvent({ tags: ['ambient'] })])
    expect(await store.loadEventsByTag('techno')).toHaveLength(0)
    expect((await store.loadEventsByTag('ambient')).map((e) => e.uri)).toEqual([
      EVENT_URI,
    ])
  })

  it('normalizes tags into the stored payload and dedupes the batch', async () => {
    // Last write wins within one batch, and the stored payload carries the
    // trimmed, deduped tags the readers echo back.
    await store.upsertEvents([
      makeEvent({ tags: ['  Dub  ', 'Dub', '  '], name: 'First' }),
      makeEvent({ tags: ['Dub'], name: 'Last' }),
    ])
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].name).toBe('Last')
    expect(events[0].tags).toEqual(['Dub'])
  })
})

describe('repo state cache', () => {
  it('round-trips pds and rev and returns {} for unknown repos', async () => {
    expect(await store.getRepoState('did:plc:test')).toEqual({})
    await store.setRepoState('did:plc:test', { pds: 'https://pds.example.com' })
    expect(await store.getRepoState('did:plc:test')).toEqual({
      pds: 'https://pds.example.com',
    })
  })

  it('keys on the trimmed did and ignores blanks, like every state writer', async () => {
    await store.setRepoState('  did:plc:pad  ', { rev: 'r' })
    expect(await store.getRepoState('did:plc:pad')).toEqual({ rev: 'r' })
    await store.setRepoState('   ', { rev: 'junk' })
    expect(await store.getRepoState('   ')).toEqual({})
    await store.markRepoSynced('   ', 5)
    expect(await store.getRepoSyncTimes()).toEqual({})
  })
})

describe('searchEvents dispatch', () => {
  it('routes q to text search, tag to the tag read, and nothing to everything', async () => {
    await store.upsertEvents([
      makeEvent({ name: 'Ambient Night', tags: ['ambient'] }),
      makeEvent({
        uri: 'at://did:plc:test/community.lexicon.calendar.event/rk2',
        rkey: 'rk2',
        name: 'Techno Night',
        tags: ['techno'],
      }),
    ])
    expect(
      (await store.searchEvents({ q: 'ambi' })).map((e) => e.name),
    ).toEqual(['Ambient Night'])
    expect(
      (await store.searchEvents({ tag: 'techno' })).map((e) => e.name),
    ).toEqual(['Techno Night'])
    expect(await store.searchEvents({})).toHaveLength(2)
    // 'all' is the pickers' clear-the-filter sentinel, not a tag.
    expect(await store.searchEvents({ tag: 'all' })).toHaveLength(2)
  })

  it('finds a description-only match — one haystack on both sides now', async () => {
    await store.upsertEvent(
      makeEvent({ name: 'Untitled', description: 'A night of gamelan music' }),
    )
    expect(
      (await store.searchEvents({ q: 'gamel' })).map((e) => e.uri),
    ).toEqual([EVENT_URI])
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteEvent,
  loadActivity,
  trimStore,
  upsertEvent,
  upsertEvents,
} from './store'
import type { VenueEvent } from './types'

const NOW = Date.parse('2026-10-04T12:00:00.000Z')

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  const rkey = overrides.rkey ?? 'rk1'
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
    rkey,
    name: 'Event',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-10T20:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('activity log (memory store)', () => {
  it('records an added entry for a first-seen event', async () => {
    await upsertEvents([makeEvent({ cid: 'bafy1' })], NOW)
    const entries = await loadActivity()
    expect(entries).toEqual([
      {
        kind: 'added',
        uri: makeEvent().uri,
        at: '2026-10-01T00:00:00.000Z',
      },
    ])
  })

  it('stays quiet on a re-upsert of the same record', async () => {
    await upsertEvents([makeEvent({ cid: 'bafy1' })], NOW)
    await upsertEvents([makeEvent({ cid: 'bafy1' })], NOW + 1000)
    expect(await loadActivity()).toHaveLength(1)
  })

  it('records an update when the record changes, newest first', async () => {
    await upsertEvents([makeEvent({ cid: 'bafy1' })], NOW)
    await upsertEvents(
      [makeEvent({ cid: 'bafy2', name: 'Renamed' })],
      NOW + 1000,
    )
    const entries = await loadActivity()
    expect(entries.map((e) => e.kind)).toEqual(['updated', 'added'])
    expect(entries[0].at).toBe(new Date(NOW + 1000).toISOString())
  })

  it('collapses repeated updates of one event into a single entry', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })], NOW)
    await upsertEvents([makeEvent({ cid: 'c2', name: 'v2' })], NOW + 1000)
    await upsertEvents([makeEvent({ cid: 'c3', name: 'v3' })], NOW + 2000)
    const entries = await loadActivity()
    expect(entries.map((e) => e.kind)).toEqual(['updated', 'added'])
    expect(entries[0].at).toBe(new Date(NOW + 2000).toISOString())
  })

  it('removes an event’s entries when the event is deleted', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })], NOW)
    expect(await loadActivity()).toHaveLength(1)
    await deleteEvent(makeEvent().uri)
    expect(await loadActivity()).toHaveLength(0)
  })

  it('records a cancellation transition', async () => {
    await upsertEvent(makeEvent({ cid: 'bafy1' }))
    await upsertEvents(
      [
        makeEvent({
          cid: 'bafy2',
          status: 'community.lexicon.calendar.event#cancelled',
        }),
      ],
      NOW,
    )
    expect((await loadActivity())[0].kind).toBe('cancelled')
  })

  it('respects the limit argument', async () => {
    await upsertEvents(
      [
        makeEvent({ rkey: 'a', cid: 'c1', createdAt: '2026-10-01T00:00:00Z' }),
        makeEvent({ rkey: 'b', cid: 'c2', createdAt: '2026-10-02T00:00:00Z' }),
        makeEvent({ rkey: 'c', cid: 'c3', createdAt: '2026-10-03T00:00:00Z' }),
      ],
      NOW,
    )
    const entries = await loadActivity(2)
    expect(entries).toHaveLength(2)
    expect(entries[0].uri).toContain('/c')
    expect(await loadActivity(0)).toEqual([])
  })

  it('ages activity out with the ingest horizon on trim', async () => {
    // createdAt far behind the ingest horizon; the event itself stays (its
    // startsAt is in range) but the stale "added" news is dropped.
    await upsertEvents(
      [makeEvent({ cid: 'bafy1', createdAt: '2020-01-01T00:00:00.000Z' })],
      NOW,
    )
    expect(await loadActivity()).toHaveLength(1)
    await trimStore(NOW)
    expect(await loadActivity()).toHaveLength(0)
  })
})

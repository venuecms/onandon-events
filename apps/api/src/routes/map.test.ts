import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '@onandon/events-core/test/event'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { cdnPolicy, freshApp } from '../test/fresh-app.ts'
import type { MapEventsPayload } from '@onandon/events-contracts'
import type { ApiApp } from '../app.ts'

// The public leg only. The followed map reads the viewer's follow list and is
// session surface, so it is deliberately not here — and this route carrying
// `publicCache()` is what would make reaching for a session on it a throw
// rather than a silently poisoned entry.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'

const BERGHAIN = makeTestEvent(VENUE, 'berghain', {
  name: 'Berlin Noise Night',
  createdAt: '2026-10-01T00:00:00.000Z',
  startsAt: '2026-10-04T20:00:00.000Z',
  locations: [
    { name: 'Berghain', locality: 'Berlin', country: 'DE' },
    { latitude: '52.5111', longitude: '13.4432' },
  ],
  tags: ['techno'],
})

// Same coordinate, so the two share a pin.
const BERGHAIN_LATER = makeTestEvent(VENUE, 'berghain-2', {
  name: 'Another Berghain Night',
  createdAt: '2026-10-01T00:00:00.000Z',
  startsAt: '2026-10-11T20:00:00.000Z',
  locations: [
    { name: 'Berghain', locality: 'Berlin', country: 'DE' },
    { latitude: '52.5111', longitude: '13.4432' },
  ],
})

// No coordinates at all, so it counts toward `matched` and never plots.
const ONLINE = makeTestEvent(VENUE, 'online', {
  name: 'Online Stream',
  createdAt: '2026-10-01T00:00:00.000Z',
  startsAt: '2026-10-06T20:00:00.000Z',
  mode: 'virtual',
})

let app: ApiApp

describe('GET /v1/map/events against a populated store', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(async () => {
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents([BERGHAIN, BERGHAIN_LATER, ONLINE])
  })

  // With no filter there is nothing to show yet and the page asks for a
  // location — but the index-wide counts still travel, and still cache.
  it('answers an unfiltered read with the counts and no pins', async () => {
    const response = await app.request('/v1/map/events')

    expect(response.status).toBe(200)
    expect((await response.json()) as MapEventsPayload).toMatchObject({
      scope: 'needs-location',
      pins: [],
      matched: 0,
      plotted: 0,
      total: 3,
    })
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('groups events sharing a coordinate onto one pin', async () => {
    const response = await app.request(
      '/v1/map/events?lat=52.5111&lng=13.4432&radius=50',
    )

    const body = (await response.json()) as MapEventsPayload
    expect(body.scope).toBe('all')
    expect(body.pins).toHaveLength(1)
    expect(body.pins[0].events.map((e) => e.rkey)).toEqual([
      'berghain',
      'berghain-2',
    ])
    expect(body.pins[0].events[0].venue).toBe('Berghain, Berlin, DE')
  })

  // The counts are deliberately separate: a map with one pin out of three
  // matching events is doing its job, because most records carry no
  // coordinates.
  it('counts what matched apart from what could be plotted', async () => {
    const response = await app.request(
      '/v1/map/events?lat=52.5111&lng=13.4432&radius=50',
    )

    expect((await response.json()) as MapEventsPayload).toMatchObject({
      matched: 2,
      plottable: 2,
      plotted: 2,
      total: 3,
    })
  })

  it('is the projection the store and toMapEventsPayload would have produced', async () => {
    const { countEvents, loadMapEvents, loadModes } =
      await import('@onandon/events-core/events/store')
    const { toMapEventsPayload } =
      await import('@onandon/events-core/map/points')
    const filters = { lat: 52.5111, lng: 13.4432, radius: 50 }
    const [{ events, matched, plottable }, total, modes] = await Promise.all([
      loadMapEvents(filters, NOW),
      countEvents(),
      loadModes(),
    ])
    const expected = toMapEventsPayload(events, {
      total,
      modes,
      matched,
      plottable,
    })

    const response = await app.request(
      '/v1/map/events?lat=52.5111&lng=13.4432&radius=50',
    )

    expect((await response.json()) as MapEventsPayload).toEqual({
      ...expected,
      scope: 'all',
    })
  })

  // A filter that matches nothing against a populated index is a real answer,
  // and `total` is what says the index is populated.
  it('holds a filter that matches nothing at the edge', async () => {
    const response = await app.request('/v1/map/events?q=nothingmatchesthis')

    const body = (await response.json()) as MapEventsPayload
    expect(body.pins).toEqual([])
    expect(body.total).toBe(3)
    expect(cdnPolicy(response)).toContain('s-maxage')
  })
})

describe('GET /v1/map/events against a cold store', () => {
  usePgStore({ nowMs: NOW })

  it('answers an empty map and leaves it dynamic', async () => {
    const response = await (await freshApp()).request('/v1/map/events')

    expect(response.status).toBe(200)
    expect((await response.json()) as MapEventsPayload).toEqual({
      total: 0,
      modes: [],
      pins: [],
      matched: 0,
      plottable: 0,
      plotted: 0,
      scope: 'needs-location',
    })
    expect(cdnPolicy(response)).toBeNull()
  })
})

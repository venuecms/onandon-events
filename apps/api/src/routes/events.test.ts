import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '@onandon/events-core/test/event'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { cdnPolicy, freshApp } from '../test/fresh-app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import type {
  EventsPayload,
  FacetOption,
  VenueEvent,
} from '@onandon/events-contracts'
import type { ApiApp } from '../app.ts'

// Parity with the server fn these replace: the same core calls, the same
// `cache()` entries, and above all the same answer to "is this worth holding
// at the edge" — the rule that makes an empty feed dynamic and a populated one
// cacheable.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'

function makeEvent(rkey: string, overrides: Partial<VenueEvent> = {}) {
  return makeTestEvent(VENUE, rkey, {
    name: `Event ${rkey}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  })
}

const BERLIN = makeEvent('berlin', {
  name: 'Berlin Noise Night',
  startsAt: '2026-10-04T20:00:00.000Z',
  locations: [
    { name: 'Berghain', locality: 'Berlin', country: 'DE' },
    { latitude: '52.5111', longitude: '13.4432' },
  ],
  tags: ['drone', 'techno'],
})

const STOCKHOLM = makeEvent('sthlm', {
  name: 'Stockholm Show',
  startsAt: '2026-10-05T20:00:00.000Z',
  locations: [
    {
      name: 'Fylkingen',
      locality: 'Stockholm',
      country: 'SE',
      latitude: '59.315',
      longitude: '18.032',
    },
  ],
  tags: ['drone'],
})

let app: ApiApp

describe('GET /v1/events against a populated store', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(async () => {
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents([BERLIN, STOCKHOLM])
  })

  it('answers the first page with its summary fields', async () => {
    const response = await app.request('/v1/events')

    expect(response.status).toBe(200)
    const body = (await response.json()) as EventsPayload
    expect(body.events.map((e) => e.rkey)).toEqual(['berlin', 'sthlm'])
    expect(body.matched).toBe(2)
    expect(body.matchedExact).toBe(true)
    expect(body.total).toBe(2)
    expect(body.nextCursor).toBeNull()
  })

  it('is the page the store would have answered for the same filters', async () => {
    const { loadFeedPage } = await import('@onandon/events-core/events/store')
    const expected = await loadFeedPage({ q: 'noise' }, { limit: 24 }, NOW)

    const response = await app.request('/v1/events?q=noise')

    expect((await response.json()) as EventsPayload).toMatchObject({
      events: expected.events,
      matched: expected.matched,
      matchedExact: expected.matchedExact,
      total: expected.total,
    })
  })

  it('reads the geo and tag params off the query string', async () => {
    const response = await app.request(
      '/v1/events?lat=52.5111&lng=13.4432&radius=10&tag=techno',
    )

    const body = (await response.json()) as EventsPayload
    expect(body.events.map((e) => e.rkey)).toEqual(['berlin'])
  })

  it('takes a repeated tag param as the multi-select it is', async () => {
    const response = await app.request('/v1/events?tag=techno&tag=drone')

    const body = (await response.json()) as EventsPayload
    expect(body.events.map((e) => e.rkey)).toEqual(['berlin', 'sthlm'])
  })

  it('holds a populated page at the edge', async () => {
    expect(cdnPolicy(await app.request('/v1/events'))).toContain('s-maxage')
  })

  // A filter that matches nothing against a populated store is a real answer,
  // unlike the cold store below.
  it('holds an empty result from a populated store at the edge', async () => {
    const response = await app.request('/v1/events?q=nothingmatchesthis')

    expect(((await response.json()) as EventsPayload).events).toEqual([])
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('drops the summary fields from a cursor page, rather than sending a plausible zero', async () => {
    const first = (await (
      await app.request('/v1/events?limit=1')
    ).json()) as EventsPayload
    expect(first.nextCursor).not.toBeNull()

    const next = (await (
      await app.request(
        `/v1/events?limit=1&cursor=${encodeURIComponent(first.nextCursor as string)}`,
      )
    ).json()) as EventsPayload

    expect(next.events.map((e) => e.rkey)).toEqual(['sthlm'])
    expect(next).not.toHaveProperty('total')
    expect(next).not.toHaveProperty('modes')
  })
})

// A fresh deploy's ingestion may be seconds away, and pinning "0 events" at
// the edge would outlast it by the whole window.
describe('GET /v1/events against a cold store', () => {
  usePgStore({ nowMs: NOW })

  it('answers an empty page and leaves it dynamic', async () => {
    const response = await (await freshApp()).request('/v1/events')

    expect(response.status).toBe(200)
    expect((await response.json()) as EventsPayload).toMatchObject({
      events: [],
      matched: 0,
      total: 0,
    })
    expect(cdnPolicy(response)).toBeNull()
  })
})

describe('GET /v1/events/facets', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(async () => {
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents([BERLIN, STOCKHOLM])
  })

  it('offers the cities the store knows', async () => {
    const response = await app.request('/v1/events/facets?facet=city')

    expect(response.status).toBe(200)
    const options = (await response.json()) as FacetOption[]
    expect(options.map((o) => o.value).sort()).toEqual(['Berlin', 'Stockholm'])
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('is the options the store and the collector would have produced', async () => {
    const { facetCandidateEvents } =
      await import('@onandon/events-core/events/store')
    const { collectFacetOptions } =
      await import('@onandon/events-core/events/filter')
    const expected = collectFacetOptions(
      await facetCandidateEvents('', 1000),
      'tag',
      '',
      20,
    )

    const response = await app.request('/v1/events/facets?facet=tag')

    expect((await response.json()) as FacetOption[]).toEqual(expected)
  })

  // The candidate set is capped, so an empty result is not evidence the store
  // is empty — caching it would pin dead filter pickers at the edge.
  it('leaves an empty answer dynamic', async () => {
    const response = await app.request(
      '/v1/events/facets?facet=city&q=nowherecity',
    )

    expect((await response.json()) as FacetOption[]).toEqual([])
    expect(cdnPolicy(response)).toBeNull()
  })

  // The caller's number, not the resolved one: clampLimit truncates it, and
  // the sibling feed route accepts the same value.
  it('rounds a fractional limit instead of refusing it', async () => {
    const response = await app.request('/v1/events/facets?facet=city&limit=1.5')

    expect(response.status).toBe(200)
    expect((await response.json()) as FacetOption[]).toHaveLength(1)
  })

  it('rejects a facet kind the store has no index for', async () => {
    const response = await app.request('/v1/events/facets?facet=colour')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({ code: 'validation_failed' })
  })
})

describe('GET /v1/events/{did}/{rkey}', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(async () => {
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents([BERLIN])
  })

  it('is the record lookupEvent resolves', async () => {
    const { lookupEvent } = await import('@onandon/events-core/events/lookup')
    const expected = await lookupEvent(VENUE, 'berlin')

    const response = await app.request(`/v1/events/${VENUE}/berlin`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expected)
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  // A junk path segment should not reach the store at all: the venue reads
  // refuse one for the same reason, and a 404 here is deliberately uncacheable
  // so every repeat would pay for the reads again.
  it('refuses a DID-shaped segment that is not a DID', async () => {
    const response = await app.request('/v1/events/not-a-did/berlin')

    expect(response.status).toBe(400)
    // The same code and shape the venue reads answer, so one malformed DID
    // reads the same to a client whichever route it reached.
    expect(await response.json()).toMatchObject({
      code: 'validation_failed',
      issues: [{ path: 'did', message: 'an event DID is required' }],
    })
  })

  // The server fn answered a miss with null for a route that renders a
  // not-found page; over HTTP that is a 404. It stays dynamic either way — an
  // event that lands moments later must not be 404 from the edge all window.
  it('answers a miss 404, and never pins it at the edge', async () => {
    const response = await app.request(`/v1/events/${VENUE}/never-published`)

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({ code: 'not_found' })
    expect(cdnPolicy(response)).toBeNull()
  })
})

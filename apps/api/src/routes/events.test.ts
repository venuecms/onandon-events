import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '@onandon/events-core/test/event'
import {
  FEED_CLOCK_QUANTUM_MS,
  feedClockMs,
} from '@onandon/events-core/events/page'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { cdnPolicy, freshApp } from '../test/fresh-app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import type {
  EventsPayload,
  FacetOption,
  VenueEvent,
} from '@onandon/events-contracts'
import type { ApiApp } from '../app.ts'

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

// The quantized clock is only observable off a boundary, so the wall clock sits
// mid-window with an event that started inside it: under the wall clock that
// event is past, under the window's clock it is still the soonest upcoming one.
const WINDOW = NOW
const MID_WINDOW = WINDOW + 90_000

const JUST_STARTED = makeEvent('juststarted', {
  startsAt: new Date(WINDOW + 30_000).toISOString(),
})
const PAST = makeEvent('past', { startsAt: '2026-09-20T20:00:00.000Z' })
const UNDATED = makeEvent('undated')

// Upcoming ascending with undated last, then past.
const WALK_ORDER = ['juststarted', 'berlin', 'sthlm', 'undated', 'past']

describe('GET /v1/events on a quantized feed clock', () => {
  usePgStore({ nowMs: MID_WINDOW })

  beforeEach(async () => {
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents([BERLIN, STOCKHOLM, JUST_STARTED, PAST, UNDATED])
  })

  async function firstPageCursor(at: number): Promise<string> {
    vi.setSystemTime(at)
    // A fresh graph per session: the in-process layer would otherwise hand the
    // second session the first one's page, cursor and all.
    const response = await (await freshApp()).request('/v1/events?limit=1')
    const body = (await response.json()) as EventsPayload
    return body.nextCursor as string
  }

  async function walk(onPage?: () => void): Promise<string[]> {
    const walked: string[] = []
    let cursor: string | null = null
    for (let i = 0; i < WALK_ORDER.length + 2; i++) {
      const query = cursor
        ? `/v1/events?limit=1&cursor=${encodeURIComponent(cursor)}`
        : '/v1/events?limit=1'
      const body = (await (await app.request(query)).json()) as EventsPayload
      walked.push(...body.events.map((e) => e.rkey))
      cursor = body.nextCursor
      onPage?.()
      if (!cursor) break
    }
    expect(cursor).toBeNull()
    return walked
  }

  // Without this the fixture clock could drift onto a boundary and every walk
  // below would pass whether the clock is quantized or not.
  it('runs mid-window, where the wall clock and the window clock disagree', () => {
    expect(feedClockMs(MID_WINDOW)).toBe(WINDOW)
    expect(JUST_STARTED.startsAt).toBeDefined()
    const startsAt = Date.parse(JUST_STARTED.startsAt as string)
    expect(startsAt).toBeGreaterThan(WINDOW)
    expect(startsAt).toBeLessThan(MID_WINDOW)
  })

  it('walks the whole feed across the bucket boundary without skips or repeats', async () => {
    expect(await walk()).toEqual(WALK_ORDER)
  })

  it('walks it the same way when the wall clock leaves the window mid-scroll', async () => {
    let elapsed = 0
    const walked = await walk(() => {
      elapsed += FEED_CLOCK_QUANTUM_MS
      vi.setSystemTime(MID_WINDOW + elapsed)
    })

    expect(walked).toEqual(WALK_ORDER)
  })

  it('mints one cursor for every session in a window, and a new one in the next', async () => {
    const early = await firstPageCursor(WINDOW + 10_000)
    const late = await firstPageCursor(WINDOW + 110_000)
    const nextWindow = await firstPageCursor(WINDOW + FEED_CLOCK_QUANTUM_MS)

    expect(late).toBe(early)
    expect(nextWindow).not.toBe(early)
  })

  it('answers a cursor whose clock is past any renderable date as a first page', async () => {
    const response = await app.request(
      `/v1/events?cursor=${encodeURIComponent('v1|1e21|0|0|at://junk')}`,
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as EventsPayload
    expect(body.events.map((e) => e.rkey)).toEqual(WALK_ORDER)
    expect(body.total).toBe(WALK_ORDER.length)
  })

  it('holds a cursor page at the edge', async () => {
    const first = (await (
      await app.request('/v1/events?limit=1')
    ).json()) as EventsPayload

    const next = await app.request(
      `/v1/events?limit=1&cursor=${encodeURIComponent(first.nextCursor as string)}`,
    )

    expect(((await next.json()) as EventsPayload).events).toHaveLength(1)
    expect(cdnPolicy(next)).toContain('s-maxage')
  })
})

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

  it('leaves an empty answer dynamic', async () => {
    const response = await app.request(
      '/v1/events/facets?facet=city&q=nowherecity',
    )

    expect((await response.json()) as FacetOption[]).toEqual([])
    expect(cdnPolicy(response)).toBeNull()
  })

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

  it('refuses a DID-shaped segment that is not a DID', async () => {
    const response = await app.request('/v1/events/not-a-did/berlin')

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      code: 'validation_failed',
      issues: [{ path: 'did', message: 'an event DID is required' }],
    })
  })

  it('answers a miss 404, and never pins it at the edge', async () => {
    const response = await app.request(`/v1/events/${VENUE}/never-published`)

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({ code: 'not_found' })
    expect(cdnPolicy(response)).toBeNull()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '@onandon/events-core/test/event'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { cdnPolicy, freshApp } from '../test/fresh-app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import type {
  VenueEventsPayload,
  VenueLabelPayload,
  VenueNewsPayload,
  VenueProfilePayload,
} from '@onandon/events-contracts'
import type { ApiApp } from '../app.ts'

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const VENUE = 'did:plc:venue'
const UNKNOWN = 'did:plc:nobodyhere'

const EVENTS = [
  makeTestEvent(VENUE, 'up1', {
    name: 'Event up1',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-04T20:00:00.000Z',
    locations: [{ name: 'Fylkingen', locality: 'Stockholm', country: 'SE' }],
  }),
  makeTestEvent(VENUE, 'up2', {
    name: 'Event up2',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-05T20:00:00.000Z',
    locations: [{ name: 'Fylkingen', locality: 'Stockholm', country: 'SE' }],
  }),
]

let app: ApiApp

// The fetch spy outlives the file: vitest reuses the worker, and the global is the worker's.
afterEach(() => {
  vi.restoreAllMocks()
})

async function seed() {
  app = await freshApp()
  const store = await import('@onandon/events-core/events/store')
  await store.upsertEvents(EVENTS)
}

describe('GET /v1/venues/{did}', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('resolves the identity a venue’s own events imply', async () => {
    const response = await app.request(`/v1/venues/${VENUE}`)

    expect(response.status).toBe(200)
    expect((await response.json()) as VenueProfilePayload).toMatchObject({
      did: VENUE,
      known: true,
      eventVenueName: 'Fylkingen',
    })
  })

  it('answers a DID it has never indexed with known: false', async () => {
    const response = await app.request(`/v1/venues/${UNKNOWN}`)

    expect(response.status).toBe(200)
    expect((await response.json()) as VenueProfilePayload).toEqual({
      did: UNKNOWN,
      known: false,
      profile: null,
      presence: null,
      eventVenueName: null,
      eventVenueSite: null,
      eventVenueAddress: null,
    })
  })

  it('leaves an unknown venue dynamic', async () => {
    expect(cdnPolicy(await app.request(`/v1/venues/${UNKNOWN}`))).toBeNull()
  })

  it('refuses a path segment that is not a DID', async () => {
    const response = await app.request('/v1/venues/not-a-did')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({
      code: 'validation_failed',
      issues: [{ path: 'did', message: 'a venue DID is required' }],
    })
  })
})

describe('GET /v1/venues/{did}/events', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('is the page getVenueEventsPage would have answered', async () => {
    const { getVenueEventsPage } =
      await import('@onandon/events-core/events/jetstream')
    const expected = await getVenueEventsPage(VENUE, { limit: 24 }, NOW)

    const response = await app.request(`/v1/venues/${VENUE}/events`)

    expect(response.status).toBe(200)
    expect((await response.json()) as VenueEventsPayload).toMatchObject({
      events: expected.events,
      matched: expected.matched,
      nextCursor: expected.nextCursor,
    })
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('reads the cursor and limit off the query string', async () => {
    const first = (await (
      await app.request(`/v1/venues/${VENUE}/events?limit=1`)
    ).json()) as VenueEventsPayload
    expect(first.events.map((e) => e.rkey)).toEqual(['up1'])

    const next = (await (
      await app.request(
        `/v1/venues/${VENUE}/events?limit=1&cursor=${encodeURIComponent(first.nextCursor as string)}`,
      )
    ).json()) as VenueEventsPayload

    expect(next.events.map((e) => e.rkey)).toEqual(['up2'])
  })

  it('never leaks another repo’s events', async () => {
    const response = await app.request(`/v1/venues/${UNKNOWN}/events`)

    expect((await response.json()) as VenueEventsPayload).toEqual({
      events: [],
      nextCursor: null,
      matched: 0,
    })
  })

  it('leaves a venue with no events dynamic', async () => {
    expect(
      cdnPolicy(await app.request(`/v1/venues/${UNKNOWN}/events`)),
    ).toBeNull()
  })
})

describe('GET /v1/venues/{did}/news', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('carries the account’s posts and holds them at the edge', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        feed: [
          {
            post: {
              uri: `at://${VENUE}/app.bsky.feed.post/p1`,
              cid: 'cid1',
              indexedAt: '2026-10-02T00:00:00.000Z',
              author: { did: VENUE, handle: 'venue.example' },
              record: {
                $type: 'app.bsky.feed.post',
                text: 'Doors at eight',
                createdAt: '2026-10-02T00:00:00.000Z',
              },
            },
          },
        ],
      }),
    )

    const response = await app.request(`/v1/venues/${VENUE}/news`)

    expect(response.status).toBe(200)
    const body = (await response.json()) as VenueNewsPayload
    expect(body.degraded).toBe(false)
    expect(body.posts.map((p) => p.text)).toEqual(['Doors at eight'])
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('reports a feed it could not read as degraded, and never caches it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('nope', { status: 500 }),
    )

    const response = await app.request(`/v1/venues/${VENUE}/news`)

    expect(response.status).toBe(200)
    expect((await response.json()) as VenueNewsPayload).toEqual({
      posts: [],
      degraded: true,
    })
    expect(cdnPolicy(response)).toBeNull()
  })

  it('leaves an account that posted nothing dynamic', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ feed: [] }))

    const response = await app.request(`/v1/venues/${VENUE}/news`)

    expect((await response.json()) as VenueNewsPayload).toEqual({
      posts: [],
      degraded: false,
    })
    expect(cdnPolicy(response)).toBeNull()
  })
})

describe('GET /v1/venues/{did}/label', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('is the label loadVenueLabel resolves', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ handle: 'fylkingen.example', displayName: 'Fylkingen' }),
    )
    const { loadVenueLabel } = await import('@onandon/events-core/venues/label')
    const expected = await loadVenueLabel(VENUE)

    const response = await app.request(`/v1/venues/${VENUE}/label`)

    expect(response.status).toBe(200)
    expect((await response.json()) as VenueLabelPayload).toEqual({
      label: expected,
    })
  })

  it('leaves an unresolved label dynamic', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('nope', { status: 500 }),
    )

    const response = await app.request(`/v1/venues/${UNKNOWN}/label`)

    expect((await response.json()) as VenueLabelPayload).toEqual({
      label: null,
    })
    expect(cdnPolicy(response)).toBeNull()
  })
})

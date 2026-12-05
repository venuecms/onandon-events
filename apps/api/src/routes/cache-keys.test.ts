import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cursorOfFeedKey,
  feedClockMs,
  PREVIEW_PAGE_SIZE,
} from '@onandon/events-core/events/page'
import { makeTestEvent } from '@onandon/events-core/test/event'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { freshApp } from '../test/fresh-app.ts'
import type { EventsPayload } from '@onandon/events-contracts'
import type * as CoreRedis from '@onandon/events-core/redis'
import type { ApiApp } from '../app.ts'

// The cache's own client, which the service configures from REDIS_URL a test
// has none of.
const redis = vi.hoisted(() => ({
  entries: new Map<string, string>(),
  client: {
    get: vi.fn(),
    set: vi.fn(),
  },
}))

vi.mock('@onandon/events-core/redis', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreRedis>()
  return {
    ...actual,
    failFastRedisClient: () => () => Promise.resolve(redis.client),
  }
})

const NOW = feedClockMs(Date.parse('2026-10-03T12:00:00.000Z'))
const VENUE = 'did:plc:venue'

// Berlin, on the grid a reader writes, and enough of them to page.
const EVENTS = Array.from({ length: PREVIEW_PAGE_SIZE + 2 }, (_, i) =>
  makeTestEvent(VENUE, `event${i}`, {
    name: `Event ${i}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: new Date(NOW + (i + 1) * 3_600_000).toISOString(),
    locations: [{ latitude: '52.5111', longitude: '13.4432' }],
  }),
)

const NEARBY = '?lat=52.51&lng=13.44&radius=10'
const JITTERED = '?lat=52.510001&lng=13.4400001&radius=10'

function keysOfType(type: string): string[] {
  return [...redis.entries.keys()].filter((key) => key.includes(`:${type}:`))
}

function pageKeys(): string[] {
  return keysOfType('feedPage')
}

function mapKeys(): string[] {
  return keysOfType('mapEvents')
}

async function payload(response: Response): Promise<EventsPayload> {
  expect(response.status).toBe(200)
  return (await response.json()) as EventsPayload
}

let app: ApiApp

describe('a public page caches only the keys it issued', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(async () => {
    redis.entries.clear()
    redis.client.get.mockImplementation((key: string) =>
      Promise.resolve(redis.entries.get(key) ?? null),
    )
    redis.client.set.mockImplementation((key: string, value: string) => {
      redis.entries.set(key, value)
      return Promise.resolve('OK')
    })
    app = await freshApp()
    const store = await import('@onandon/events-core/events/store')
    await store.upsertEvents(EVENTS)
  })

  it('writes the entry a filter on the grid asks for', async () => {
    const body = await payload(await app.request(`/v1/events${NEARBY}`))

    expect(body.events).toHaveLength(EVENTS.length)
    expect(pageKeys()).toHaveLength(1)
  })

  it('answers a coordinate off the grid from that entry, not a new one', async () => {
    const gridded = await payload(await app.request(`/v1/events${NEARBY}`))
    const issued = pageKeys()

    // A fresh graph, so the answer can only come from the entry above.
    const jittered = await payload(
      await (await freshApp()).request(`/v1/events${JITTERED}`),
    )

    expect(jittered).toEqual(gridded)
    expect(pageKeys()).toEqual(issued)
  })

  it('writes no entry for a filter value that matched nothing', async () => {
    const body = await payload(
      await app.request('/v1/events?tag=zzz-no-such-tag'),
    )

    expect(body.events).toEqual([])
    expect(body.total).toBe(EVENTS.length)
    expect(pageKeys()).toEqual([])
  })

  it('writes no map entry for filters that plotted nothing', async () => {
    const response = await app.request('/v1/map/events?tag=zzz-no-such-tag')

    expect(response.status).toBe(200)
    expect(((await response.json()) as { pins: unknown[] }).pins).toEqual([])
    // The index-wide summary is a key of its own, and the only one admitted here.
    expect(mapKeys()).toHaveLength(1)
  })

  it('writes an empty answer whose filters are a set it bounds', async () => {
    const body = await payload(await app.request('/v1/events?mode=virtual'))

    expect(body.events).toEqual([])
    expect(pageKeys()).toHaveLength(1)
  })

  it('answers a page size it does not cache', async () => {
    const body = await payload(await app.request('/v1/events?limit=7'))

    expect(body.events).toHaveLength(7)
    expect(pageKeys()).toEqual([])
  })

  it('answers a forged cursor without caching the page it names', async () => {
    const first = await payload(
      await app.request(`/v1/events?limit=${PREVIEW_PAGE_SIZE}`),
    )
    expect(first.nextCursor).not.toBeNull()
    const issued = pageKeys()
    const forged = cursorOfFeedKey(
      { t: NOW + 3_600_000, uri: `at://${VENUE}/forged/rkey` },
      NOW,
    )

    const page = await payload(
      await app.request(
        `/v1/events?limit=${PREVIEW_PAGE_SIZE}&cursor=${encodeURIComponent(forged)}`,
      ),
    )

    const { loadFeedPage } = await import('@onandon/events-core/events/store')
    const expected = await loadFeedPage(
      {},
      { cursor: forged, limit: PREVIEW_PAGE_SIZE },
      NOW,
    )
    expect(page.events).toEqual(expected.events)
    expect(pageKeys()).toEqual(issued)
  })

  it('caches the cursor page its own first page handed out', async () => {
    const first = await payload(
      await app.request(`/v1/events?limit=${PREVIEW_PAGE_SIZE}`),
    )
    const issued = pageKeys()

    const next = await payload(
      await app.request(
        `/v1/events?limit=${PREVIEW_PAGE_SIZE}&cursor=${encodeURIComponent(first.nextCursor as string)}`,
      ),
    )

    expect(next.events).toHaveLength(EVENTS.length - PREVIEW_PAGE_SIZE)
    expect(pageKeys()).toHaveLength(issued.length + 1)
  })
})

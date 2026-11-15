import { describe, expect, it } from 'vitest'
import { FakeRedis } from '@atoll/core/test/fake-redis'
import { usePgStore } from '@atoll/core/test/store-fixture'
import { createApp } from '../app.ts'

const fakeRedis = async () => new FakeRedis()

// The smoke test the scaffold exists to make possible: the whole service,
// every middleware, booted against the same fixtures the store suites use.
describe('the service, booted against the fixtures', () => {
  usePgStore()

  it('reports both dependencies healthy', async () => {
    const response = await createApp({
      health: { getRedis: fakeRedis },
    }).request('/healthz')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'ok',
      checks: { db: { status: 'ok' }, redis: { status: 'ok' } },
    })
  })

  it('never lets its own answer be cached', async () => {
    const response = await createApp({
      health: { getRedis: fakeRedis },
    }).request('/healthz')

    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  // Redis holds the activity log, sessions and a cache; losing it degrades
  // features rather than the service, and no redis at all is a supported
  // configuration.
  it('stays healthy with no redis configured', async () => {
    const response = await createApp({
      health: { getRedis: async () => null },
    }).request('/healthz')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      checks: { redis: { status: 'skipped' } },
    })
  })

  it('reports down when redis is configured but will not answer', async () => {
    const response = await createApp({
      health: {
        getRedis: async () => ({
          ping: () => Promise.reject(new Error('redis unreachable')),
        }),
      },
    }).request('/healthz')

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      status: 'down',
      checks: { db: { status: 'ok' }, redis: { status: 'down' } },
    })
  })
})

// Postgres is the event store, so no connection is a failure and not a mode.
// No fixture here, so nothing is behind the db seam.
describe('the service with no database', () => {
  it('reports down', async () => {
    const response = await createApp({
      health: { getRedis: fakeRedis },
    }).request('/healthz')

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      status: 'down',
      checks: {
        db: { status: 'down', detail: 'DATABASE_URL is not configured' },
      },
    })
  })
})

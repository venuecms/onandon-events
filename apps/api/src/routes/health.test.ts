import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '@onandon/events-core/test/fake-redis'
import {
  clearDbSeam,
  installDbSeam,
  pgliteDb,
} from '@onandon/events-core/test/pglite'
import { usePgStore } from '@onandon/events-core/test/store-fixture'
import { createApp } from '../app.ts'
import { HEALTH_TIMEOUT_MS } from './health.ts'
import type { DbClient, DbRow } from '@onandon/events-core/db/schema'

const fakeRedis = async () => new FakeRedis()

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

  it('stays healthy with no redis configured', async () => {
    const response = await createApp({
      health: { getRedis: async () => null },
    }).request('/healthz')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      checks: { redis: { status: 'skipped' } },
    })
  })

  it('reports degraded, not down, when redis will not answer', async () => {
    const response = await createApp({
      health: {
        getRedis: async () => ({
          ping: () => Promise.reject(new Error('redis unreachable')),
        }),
      },
    }).request('/healthz')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      status: 'degraded',
      checks: { db: { status: 'ok' }, redis: { status: 'down' } },
    })
  })

  it('never puts the underlying error in the response', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const secret = 'password authentication failed for user "onandon"'

    const response = await createApp({
      health: {
        getRedis: async () => ({
          ping: () => Promise.reject(new Error(secret)),
        }),
      },
    }).request('/healthz')

    expect(JSON.stringify(await response.json())).not.toContain('password')
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('redis'),
      expect.any(Error),
    )
  })
})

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

describe('the service against a database still resuming', () => {
  afterEach(() => {
    clearDbSeam()
    vi.useRealTimers()
  })

  it('waits out a first round trip slower than the general budget', async () => {
    const resuming: DbClient = {
      query: async <T extends DbRow = DbRow>() => {
        await new Promise((resolve) =>
          setTimeout(resolve, HEALTH_TIMEOUT_MS + 1),
        )
        return { rows: [] as Array<T> }
      },
    }
    installDbSeam(resuming)
    vi.useFakeTimers()

    const response = createApp({ health: { getRedis: fakeRedis } }).request(
      '/healthz',
    )
    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS + 1)

    expect(await (await response).json()).toMatchObject({
      checks: { db: { detail: 'the event store schema is not present' } },
    })
  })
})

describe('the service against a database with no schema', () => {
  let lite: PGlite

  beforeEach(() => {
    lite = new PGlite()
    installDbSeam(pgliteDb(lite))
  })

  afterEach(async () => {
    clearDbSeam()
    await lite.close()
  })

  it('reports down, and names the schema rather than the connection', async () => {
    const response = await createApp({
      health: { getRedis: fakeRedis },
    }).request('/healthz')

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      status: 'down',
      checks: {
        db: { status: 'down', detail: 'the event store schema is not present' },
      },
    })
  })
})

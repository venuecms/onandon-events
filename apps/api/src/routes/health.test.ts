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

  // Losing redis degrades features, not the service, so it must not pull every
  // instance out of rotation — the failure is reported and still answered 200.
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

  // The endpoint is public and unauthenticated, and a pg failure's message
  // names the host and the role it tried to authenticate as.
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

// A Supabase project that has scaled to zero answers its first connection in
// seconds, and `getDb()` only builds a pool — pg dials on the first query. So
// the budget that has to cover the resume is that query's; under the general
// one a resuming database reports down and the instance leaves the rotation
// just as it was about to be able to serve.
describe('the service against a database still resuming', () => {
  afterEach(() => {
    clearDbSeam()
    vi.useRealTimers()
  })

  // An empty answer is still an answer, and which of the two details comes
  // back is the whole assertion: the schema one means the query completed,
  // where a probe that gave up on it reports having been told nothing.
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

// The one failure the move to `supabase db push` introduces: the service no
// longer migrates, so a deploy can reach a database whose schema nobody
// pushed. It connects, it authenticates, and every read 500s — so this
// endpoint has to say which of the two it is, or the operator goes looking at
// the network for a schema they simply have not applied yet.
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

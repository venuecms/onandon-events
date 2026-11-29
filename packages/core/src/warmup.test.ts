import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_SEAM_KEY } from './db/client.ts'
import type { DbClient } from './db/schema.ts'
import { warmBackends } from './warmup.ts'

type G = typeof globalThis & Record<string, DbClient | undefined>

// The warmup dials whatever the environment names, and this suite must not
// reach a developer's real redis.
beforeEach(() => {
  vi.stubEnv('REDIS_URL', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  delete (globalThis as G)[DB_SEAM_KEY]
})

describe('warmBackends', () => {
  it('opens a database connection without waiting for a request', async () => {
    const queries: string[] = []
    ;(globalThis as G)[DB_SEAM_KEY] = {
      query: async (text) => {
        queries.push(text)
        return { rows: [] }
      },
    }

    warmBackends()

    await vi.waitFor(() => expect(queries).toEqual(['select 1']))
  })

  it('swallows a backend that is down instead of crashing the boot', async () => {
    ;(globalThis as G)[DB_SEAM_KEY] = {
      query: async () => {
        throw new Error('pg down')
      },
    }

    expect(() => warmBackends()).not.toThrow()
    // The detached failure must not surface as an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})

import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { applyMigrations } from './migrations.ts'
import { clearDbSeam, installDbSeam, pgliteDb } from './pglite.ts'
import { clearServingSeams } from './store-seams.ts'
import type { DbClient } from '../db/schema.ts'

// One PGlite per worker, truncated per test: per-file instances pushed other
// suites past the 5s timeout. Never closed, since vitest reuses the worker.
// `nowMs` pins Date; `maxAgeDays` widens the horizon past every fixture.

let shared: DbClient | undefined

async function sharedDb(): Promise<DbClient> {
  if (shared) return shared
  const instance = new PGlite()
  await applyMigrations(instance)
  shared = pgliteDb(instance)
  return shared
}

export function usePgStore(
  opts: { nowMs?: number; maxAgeDays?: number } = {},
): () => DbClient {
  let db: DbClient

  beforeAll(async () => {
    db = await sharedDb()
  })

  beforeEach(async () => {
    // Every table the store writes; a migration adding one adds it here.
    await db.query(
      `truncate events, event_extras, repo_state, venue_presence, meta`,
    )
    installDbSeam(db)
    if (opts.nowMs !== undefined) {
      // Date only: PGlite and the socket suites need real timers.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(opts.nowMs)
    }
    if (opts.maxAgeDays !== undefined) {
      vi.stubEnv('EVENT_MAX_AGE_DAYS', String(opts.maxAgeDays))
    }
  })

  afterEach(() => {
    if (opts.nowMs !== undefined) vi.useRealTimers()
    // The one owner of env stubs; freshStore leaves them alone.
    vi.unstubAllEnvs()
    clearDbSeam()
    clearServingSeams()
  })

  return () => db
}

import { DB_SEAM_KEY } from '../db/client.ts'
import type { PGlite } from '@electric-sql/pglite'
import type { DbClient, DbRow } from '../db/schema.ts'

// Shared PGlite-backed test plumbing for the Postgres store: one adapter from
// PGlite's query shape to the store's DbClient contract, and the globalThis
// seam getDb() reads. One definition, so a change to the DbClient contract (or
// the seam key) breaks every suite at this file instead of leaving one suite
// silently testing a stale adapter shape.

export function pgliteDb(instance: PGlite): DbClient {
  return {
    query: async <T extends DbRow>(text: string, values?: unknown[]) => {
      const res = await instance.query<T>(text, values ? [...values] : [])
      return { rows: res.rows }
    },
  }
}

function seams(): Record<string, unknown> {
  return globalThis
}

/** Point getDb() at this client; the seam wins over DATABASE_URL. */
export function installDbSeam(db: DbClient): void {
  seams()[DB_SEAM_KEY] = db
}

// Without this, the last injected (and by then closed) PGlite would leak into
// whatever test file runs next in this worker.
export function clearDbSeam(): void {
  delete seams()[DB_SEAM_KEY]
}

// One failing DbClient for every pg-failure test: the stub and the seam poke
// live here with the rest of the seam plumbing, so a DbClient contract change
// breaks every suite at this file instead of leaving a hand-copied stub
// "passing" without injecting a failure at all.
export function injectFailingDb(message = 'pg down'): void {
  const failing: DbClient = {
    query: async () => {
      throw new Error(message)
    },
  }
  seams()[DB_SEAM_KEY] = failing
}

import { DB_MIGRATED_SEAM_KEY, DB_SEAM_KEY } from '#/lib/db/client'
import type { PGlite } from '@electric-sql/pglite'
import type { DbClient, DbRow } from '#/lib/db/migrations'

// Shared PGlite-backed test plumbing for the Postgres store: one adapter from
// PGlite's query shape to the store's DbClient contract, and the globalThis
// seam install/cleanup getDb() reads. One definition, so a change to the
// DbClient contract (or the seam keys) breaks every suite at this file
// instead of leaving one suite silently testing a stale adapter shape.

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

// Point getDb() at this client (the seam wins over DATABASE_URL) and reset
// the migration stamp so it migrates the injected instance on first use.
export function installDbSeam(db: DbClient): void {
  seams()[DB_SEAM_KEY] = db
  delete seams()[DB_MIGRATED_SEAM_KEY]
}

// Without this, the last injected (and by then closed) PGlite would leak into
// whatever test file runs next in this worker.
export function clearDbSeam(): void {
  delete seams()[DB_SEAM_KEY]
  delete seams()[DB_MIGRATED_SEAM_KEY]
}

// Hide the database for the duration of one write, so it lands in the
// redis/memory serving leg alone — the seeding dance the pg-serving suites
// need now that upserts skip redis. One definition for the same reason the
// seam installers live here: the clear/write/reinstall ordering is exactly
// the kind of fragile sequence that drifts when hand-copied.
export async function withoutDbSeam<T>(
  db: DbClient,
  write: () => Promise<T>,
): Promise<T> {
  clearDbSeam()
  try {
    return await write()
  } finally {
    installDbSeam(db)
  }
}

// One failing DbClient for every pg-failure test (propagation, read
// fallback): the stub and the seam poke live here with the rest of the seam
// plumbing, so a DbClient contract change breaks every suite at this file
// instead of leaving a hand-copied stub "passing" without injecting a
// failure at all. Deliberately does NOT clear the migration stamp: the suite
// warms a healthy database first so the failure comes from the exercised
// write/read, not from getDb()'s migration path.
export function injectFailingDb(message = 'pg down'): void {
  const failing: DbClient = {
    query: async () => {
      throw new Error(message)
    },
  }
  seams()[DB_SEAM_KEY] = failing
}

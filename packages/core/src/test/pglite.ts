import { DB_SEAM_KEY } from '../db/client.ts'
import type { PGlite } from '@electric-sql/pglite'
import type { DbClient, DbRow } from '../db/schema.ts'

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

/** The seam wins over DATABASE_URL. */
export function installDbSeam(db: DbClient): void {
  seams()[DB_SEAM_KEY] = db
}

// Otherwise a closed PGlite leaks into the next test file in this worker.
export function clearDbSeam(): void {
  delete seams()[DB_SEAM_KEY]
}

export function injectFailingDb(message = 'pg down'): void {
  const failing: DbClient = {
    query: async () => {
      throw new Error(message)
    },
  }
  seams()[DB_SEAM_KEY] = failing
}

import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { clearDbSeam, installDbSeam, pgliteDb } from './pglite'
import { clearServingSeams } from './store-seams'
import { runMigrations } from '#/lib/db/migrations'
import type { DbClient } from '#/lib/db/migrations'

// The lifecycle every suite that drives src/lib/events/store.ts needs, now
// that Postgres is the event store (VEN-980) and there is no in-memory
// fallback behind it:
//
//  - a migrated PGlite behind the db seam;
//  - emptied between tests, so one test's rows cannot reach the next;
//  - the redis/memory seams cleared, so neither can a stale social log;
//  - optionally a fixed serving horizon.
//
// One instance per WORKER, truncated per test. Booting WASM Postgres and
// running the migrations costs ~400ms and tens of MB; nine suites hold ~300
// tests between them, so per-test that is minutes of wall clock, and even
// per-file it is nine live WASM heaps per worker — enough memory pressure to
// push unrelated PGlite suites past the default 5s timeout. A TRUNCATE is
// microseconds and isolates exactly as well: the seam hands back the same
// client, and nothing in these suites inspects the schema.
//
// Never closed, deliberately. Vitest reuses a worker across files, so an
// afterAll close would leave the next file in that worker holding a dead
// instance; PGlite is in-process WASM with no sockets, so the process exit
// is the teardown.
//
// The horizon matters more than it looks. Every store read imposes it (see
// servingCutoffMs), derived from Date.now() — so a fixture dated relative to a
// literal `NOW` reads as present or absent depending on when the suite runs,
// and a suite green today starts failing in a month. Two ways to hold it
// still, and which one is right says what the suite is about:
//
//  - `nowMs` pins Date, for a suite whose subject *is* retention (what ages
//    out, what a trim keeps);
//  - `maxAgeDays` widens the horizon past every fixture, for a suite that
//    merely has to store an event and read it back.
//
// Call it at file or describe scope; the hooks register in that order, so a
// suite's own beforeEach still runs after this one (which is what lets
// freshStore() re-import the store module against an already-installed seam).

let shared: DbClient | undefined

async function sharedDb(): Promise<DbClient> {
  if (shared) return shared
  const db = pgliteDb(new PGlite())
  // Migrated here rather than through getDb()'s per-process stamp: the stamp
  // is cleared with the seam between tests, and re-running the migrator on
  // every one of them is most of what this fixture exists to avoid.
  // runMigrations is idempotent either way.
  await runMigrations(db)
  shared = db
  return db
}

export function usePgStore(
  opts: { nowMs?: number; maxAgeDays?: number } = {},
): () => DbClient {
  let db: DbClient

  beforeAll(async () => {
    db = await sharedDb()
  })

  beforeEach(async () => {
    // Every table the store writes. Listed rather than discovered from the
    // catalog so schema_migrations is never in it — truncating the ledger
    // would make getDb() re-run the whole migrator on the next test.
    await db.query(
      `truncate events, event_extras, repo_state, venue_presence, meta`,
    )
    installDbSeam(db)
    if (opts.nowMs !== undefined) {
      // Date only: PGlite and the socket suites need real timers.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(opts.nowMs)
    }
    // Read per call (see ingestCutoffMs), so a plain stub is enough.
    if (opts.maxAgeDays !== undefined) {
      vi.stubEnv('EVENT_MAX_AGE_DAYS', String(opts.maxAgeDays))
    }
  })

  afterEach(() => {
    if (opts.nowMs !== undefined) vi.useRealTimers()
    // Unconditional, and the reason freshStore no longer resets stubs itself:
    // the env lifecycle belongs to one owner, or the two take turns clobbering
    // each other (a REDIS_URL stub leaking into the next file, or this
    // fixture's horizon being wiped by a freshStore call it wrapped).
    vi.unstubAllEnvs()
    clearDbSeam()
    clearServingSeams()
  })

  return () => db
}

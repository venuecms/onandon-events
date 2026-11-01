import '@tanstack/react-start/server-only'
import pg from 'pg'
import { envNumber } from '#/lib/events/parse'
import { runMigrations } from './migrations'
import type { DbClient, DbConn } from './migrations'

// Postgres client for the event store (VEN-972). Mirrors the redis client's
// contract in src/lib/events/store.ts: gated on an env URL (absent → null, and
// callers fall back to whatever path they already have), one lazy
// global-cached client per process, and a globalThis seam tests inject a fake
// (here: PGlite) through. Unlike the redis client the cached value is a plain
// DbClient, not a promise — pg.Pool construction is synchronous (connections
// are dialed per query), so there is nothing to await until the first query.
//
// Migrations run once per process before the first query is answered. That is
// what "run on deploy" means on serverless: the first request a fresh deploy
// serves migrates, every later request awaits the same settled promise, and
// the transaction-level advisory lock in runMigrations serializes concurrent
// instances. In the steady state that first call costs one read (the fast
// path in runMigrations). scripts/db-migrate.ts does the same work ahead of
// traffic for a manual run.

const DATABASE_URL = process.env.DATABASE_URL

// Small by design: every serverless instance holds its own pool, and the
// bound that matters is instances × this. Neon's pooled endpoint multiplexes
// behind it. Sized against the replay's write pattern, not just steady
// state: the socket fires one unawaited mirror write per commit, and a
// waiter that cannot get a client within CONNECT_TIMEOUT_MS rejects — which
// reads as a failed ingest write and holds the cursor back. Ten connections
// drain a replay burst of hundreds of fast statements comfortably; raise
// PG_POOL_MAX before shrinking the timeouts if bursts ever outgrow it.
const POOL_MAX = Math.max(
  1,
  Math.floor(envNumber(process.env.PG_POOL_MAX, 10)),
)

// Every store write now awaits this pool — on the ingest critical path and,
// for two best-effort mirrors, inside user-facing requests — and
// node-postgres defaults both of these to "wait forever". A wedged endpoint
// (network blackhole, a Neon instance stuck resuming) must reject, not hang:
// a pg promise that never settles keeps runSocket's pending set open past its
// budget timers, the run promise never resolves, and the cron burns to the
// platform's 300s kill with no trim and no status report — the exact
// VEN-971 outage shape, reintroduced through the mirror leg. The defaults are
// also sized for the request paths: a swallowed mirror failure still costs
// its timeout in latency, and a non-cron function has roughly 15s, so the
// worst case has to resolve well inside that. Both are client-side timers
// (query_timeout, not statement_timeout), so they hold through Neon's
// transaction pooler, which does not persist session SETs.
const CONNECT_TIMEOUT_MS = Math.max(
  1,
  Math.floor(envNumber(process.env.PG_CONNECT_TIMEOUT_MS, 5_000)),
)
const QUERY_TIMEOUT_MS = Math.max(
  1,
  Math.floor(envNumber(process.env.PG_QUERY_TIMEOUT_MS, 10_000)),
)

// globalThis seam keys, exported so tests inject and clean up the exact slots
// this module reads instead of re-typing the strings.
export const DB_SEAM_KEY = '__venue_events_db__'
export const DB_MIGRATED_SEAM_KEY = '__venue_events_db_migrated__'

type G = typeof globalThis &
  Record<string, DbClient | Promise<void> | undefined>

function poolClient(pool: pg.Pool): DbClient {
  return {
    query: async (text, values) => pool.query(text, values as unknown[]),
    withConn: async (fn) => {
      const client = await pool.connect()
      const conn: DbConn = {
        query: async (text, values) => client.query(text, values as unknown[]),
      }
      try {
        const result = await fn(conn)
        client.release()
        return result
      } catch (err) {
        // Destroy rather than recycle: the failure may have left the session
        // inside an aborted transaction (or worse, mid-protocol), and a
        // recycled connection would fail every later borrower with
        // "current transaction is aborted".
        client.release(true)
        throw err
      }
    },
  }
}

// Once per process, shared across concurrent callers; a failure un-caches
// itself so the next request retries (behind runMigrations' fast path, so a
// persistent failure costs one read per request, not repeated DDL).
function migrateOnce(db: DbClient): Promise<void> {
  const g = globalThis as G
  const existing = g[DB_MIGRATED_SEAM_KEY] as Promise<void> | undefined
  if (existing) return existing
  const pending = runMigrations(db).catch((err: unknown) => {
    g[DB_MIGRATED_SEAM_KEY] = undefined
    throw err
  })
  g[DB_MIGRATED_SEAM_KEY] = pending
  return pending
}

// The store's connection, migrated and ready, or null when DATABASE_URL is
// unset — the gate that lets every stage of VEN-972 ship dark and lets local
// dev keep running on redis/memory alone.
export async function getDb(): Promise<DbClient | null> {
  const g = globalThis as G
  let db = g[DB_SEAM_KEY] as DbClient | undefined
  if (!db) {
    if (!DATABASE_URL) return null
    const pool = new pg.Pool({
      connectionString: DATABASE_URL,
      max: POOL_MAX,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      query_timeout: QUERY_TIMEOUT_MS,
    })
    // Idle clients can error between queries (server restart, network drop);
    // without a listener that is an uncaught exception that kills the
    // process. The pool discards the broken client and the next query gets a
    // fresh one.
    pool.on('error', (err) => {
      console.error('[pg] pool error', err)
    })
    db = poolClient(pool)
    g[DB_SEAM_KEY] = db
  }
  await migrateOnce(db)
  return db
}

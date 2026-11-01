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
// behind it. Bursts larger than the pool queue in fifoGate below rather than
// racing the connect timer; raise PG_POOL_MAX if sustained throughput (not
// burst size) ever outgrows ten connections.
const POOL_MAX = Math.max(1, Math.floor(envNumber(process.env.PG_POOL_MAX, 10)))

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

// How long a task may queue for pool admission before failing (see fifoGate).
const GATE_WAIT_MS = Math.max(
  1,
  Math.floor(envNumber(process.env.PG_GATE_WAIT_MS, 60_000)),
)

// globalThis seam keys, exported so tests inject and clean up the exact slots
// this module reads instead of re-typing the strings.
export const DB_SEAM_KEY = '__venue_events_db__'
export const DB_MIGRATED_SEAM_KEY = '__venue_events_db_migrated__'

type G = typeof globalThis &
  Record<string, DbClient | Promise<void> | undefined>

// Admission gate in front of the pool, sized to it. node-postgres races
// every pool.connect() — queued waiters included — against
// connectionTimeoutMillis, so any burst of writes larger than the pool
// (the replay fires one write per commit; a backlogged window is thousands)
// turns into spurious "timeout exceeded when trying to connect" rejections.
// Each one reads as a failed ingest write, holds the cursor back, and the
// next tick replays an even larger window: a self-reinforcing wedge, seen
// in production the day the read path cut over. Behind the gate, at most
// `limit` tasks ever touch the pool, so an admitted task always finds a
// free slot and the connect timer is left to catch what it was sized for —
// an endpoint that genuinely will not answer. A burst therefore costs
// latency instead of failures. Slot hand-off on release, not decrement-then-admit: the
// latter lets a fresh caller slip past a waiter already resolved but not
// yet resumed, breaching the limit.
// Waiters do carry one bound: `waitMs`, far above any legitimate drain (the
// pool clears ~limit tasks per query-time, so a healthy backlog measures in
// seconds) but finite, so a wedged pool cannot hold a co-located SSR read
// hostage to an ingest backlog for a whole function budget. A deadline this
// loose fails only queues the old 5s timer would have failed fifty times
// over.
type GateWaiter = { admit: () => void; expired: boolean }

export function fifoGate(
  limit: number,
  waitMs: number = GATE_WAIT_MS,
): <T>(task: () => Promise<T> | T) => Promise<T> {
  let active = 0
  const waiters: GateWaiter[] = []
  const release = () => {
    let next = waiters.shift()
    while (next?.expired) next = waiters.shift()
    if (next) next.admit()
    else active--
  }
  return async <T>(task: () => Promise<T> | T): Promise<T> => {
    if (active >= limit) {
      // The releasing task's slot transfers here; `active` already counts it.
      await new Promise<void>((resolve, reject) => {
        const waiter: GateWaiter = { admit: resolve, expired: false }
        const timer = setTimeout(() => {
          waiter.expired = true
          reject(
            new Error(`pg admission queue saturated: waited ${waitMs}ms`),
          )
        }, waitMs)
        timer.unref()
        waiter.admit = () => {
          clearTimeout(timer)
          resolve()
        }
        waiters.push(waiter)
      })
    } else {
      active++
    }
    try {
      return await task()
    } finally {
      release()
    }
  }
}

function poolClient(pool: pg.Pool): DbClient {
  const admit = fifoGate(POOL_MAX)
  return {
    query: async (text, values) =>
      admit(() => pool.query(text, values as unknown[])),
    withConn: (fn) => admit(() => withPoolConn(pool, fn)),
  }
}

async function withPoolConn<T>(
  pool: pg.Pool,
  fn: (conn: DbConn) => Promise<T>,
): Promise<T> {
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

// Whether a database is configured at all — the static half of getDb()'s
// answer, for callers that only gate redis-machinery passes on it. Unlike
// getDb() this never dials or migrates, so a pg outage cannot fail a pass
// whose whole point is that it has no pg work.
export function hasDb(): boolean {
  const g = globalThis as G
  return g[DB_SEAM_KEY] !== undefined || Boolean(DATABASE_URL)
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

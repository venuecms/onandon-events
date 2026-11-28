import pg from 'pg'
import { databaseUrl, knob } from '../config.ts'
import type { DbClient } from './schema.ts'

// Postgres client for the event store (VEN-972). Mirrors the redis client's
// contract in src/lib/events/store.ts: gated on an env URL (absent → null, and
// callers fall back to whatever path they already have), one lazy
// global-cached client per process, and a globalThis seam tests inject a fake
// (here: PGlite) through. Unlike the redis client the cached value is a plain
// DbClient, not a promise — pg.Pool construction is synchronous (connections
// are dialed per query), so there is nothing to await until the first query.
//
// It does no DDL of its own: the schema is whatever `supabase db push` last
// applied from supabase/migrations/. A deploy that runs ahead of its push
// therefore fails on the missing relation, which is the intended order —
// push, then deploy.

const DATABASE_URL = databaseUrl()

// Small by design: every serverless instance holds its own pool, and the
// bound that matters is instances × this. Neon's pooled endpoint multiplexes
// behind it. Bursts larger than the pool queue in fifoGate below rather than
// racing the connect timer; raise PG_POOL_MAX if sustained throughput (not
// burst size) ever outgrows ten connections.
const POOL_MAX = Math.max(1, Math.floor(knob('pgPoolMax')))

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
const CONNECT_TIMEOUT_MS = Math.max(1, Math.floor(knob('pgConnectTimeoutMs')))
const QUERY_TIMEOUT_MS = Math.max(1, Math.floor(knob('pgQueryTimeoutMs')))

// How long a task may queue for pool admission before failing (see fifoGate).
const GATE_WAIT_MS = Math.max(1, Math.floor(knob('pgGateWaitMs')))

// globalThis seam key, exported so tests inject and clean up the exact slot
// this module reads instead of re-typing the string.
export const DB_SEAM_KEY = '__venue_events_db__'

type G = typeof globalThis & Record<string, DbClient | undefined>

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
          reject(new Error(`pg admission queue saturated: waited ${waitMs}ms`))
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
  }
}

// The store's connection, or null when DATABASE_URL is unset. Null is a
// misconfiguration, not a mode: store.ts turns it into a thrown error
// (requireDb), because Postgres is the event store and the redis leg that used
// to answer without one is gone (VEN-980). It stays a null rather than
// throwing here so the test seam can be cleared and reinstalled without the
// module caring.
export async function getDb(): Promise<DbClient | null> {
  const g = globalThis as G
  const seamed = g[DB_SEAM_KEY]
  if (seamed) return seamed
  if (!DATABASE_URL) return null
  const pool = new pg.Pool({
    connectionString: DATABASE_URL,
    max: POOL_MAX,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  })
  // Idle clients can error between queries (server restart, network drop);
  // without a listener that is an uncaught exception that kills the process.
  // The pool discards the broken client and the next query gets a fresh one.
  pool.on('error', (err) => {
    console.error('[pg] pool error', err)
  })
  const db = poolClient(pool)
  g[DB_SEAM_KEY] = db
  return db
}

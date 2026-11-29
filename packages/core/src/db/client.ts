import pg from 'pg'
import { databaseUrl, knob } from '../config.ts'
import type { DbClient } from './schema.ts'

// No DDL here: the schema is whatever `supabase db push` last applied, so push before deploy.

const DATABASE_URL = databaseUrl()

// Per serverless instance, so the real bound is instances × this; bursts queue in fifoGate.
const POOL_MAX = Math.max(1, Math.floor(knob('pgPoolMax')))

// node-postgres defaults both to "wait forever"; a wedged endpoint must reject, not hang the
// ingest cron past its budget. Client-side timers, so they survive the transaction pooler.
const CONNECT_TIMEOUT_MS = Math.max(1, Math.floor(knob('pgConnectTimeoutMs')))
const QUERY_TIMEOUT_MS = Math.max(1, Math.floor(knob('pgQueryTimeoutMs')))

const GATE_WAIT_MS = Math.max(1, Math.floor(knob('pgGateWaitMs')))

export const DB_SEAM_KEY = '__venue_events_db__'

type G = typeof globalThis & Record<string, DbClient | undefined>

// node-postgres races queued pool.connect() calls against connectionTimeoutMillis, so a burst
// larger than the pool fails spuriously; gating to the pool size turns that into latency.
// Slots are handed off on release (not decrement-then-admit) or a fresh caller can jump a waiter.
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

// Null when DATABASE_URL is unset; store.ts's requireDb turns that into an error.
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
    // Idle connections otherwise die quietly behind NATs and poolers, and the
    // next query pays a full TLS handshake.
    keepAlive: true,
  })
  // Without a listener an idle client's error is an uncaught exception that kills the process.
  pool.on('error', (err) => {
    console.error('[pg] pool error', err)
  })
  const db = poolClient(pool)
  g[DB_SEAM_KEY] = db
  return db
}

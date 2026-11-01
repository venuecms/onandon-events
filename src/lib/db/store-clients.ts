// One-shot store clients for cross-store comparison, shared by the operator
// script (store:verify) and the ops route in src/lib/db/ops.ts — the same
// anti-drift rule pgClientConn states in migrations.ts: one owner for the
// connection semantics, so the script and the endpoint can never audit the
// store under different failure behavior. Bounded connects and no
// reconnects, both torn down in finally: the gate fails loudly instead of
// retrying into a store it is reporting a verdict on.
//
// Pure module, same contract as parity.ts: no server-only marker
// (the plain-node scripts import it), relative .ts-extension imports so
// node's type-stripping resolves them.
import pg from 'pg'
import { createClient } from 'redis'
import { pgClientConn } from './migrations.ts'
import type { DbConn } from './migrations.ts'
import type { ParityRedis } from './parity.ts'

// The deletion half of the cutover is gone, so the redis client is handed
// out through the read-only ParityRedis view — reaching a mutating command
// now takes widening the type back out. (`db` is the general DbConn; the SQL
// it accepts is bounded by its callers, not by this type.)
export type OneShotStoreClients = { redis: ParityRedis; db: DbConn }

export async function withOneShotStoreClients<T>(
  urls: { redisUrl: string; databaseUrl: string },
  onRedisError: (err: unknown) => void,
  fn: (clients: OneShotStoreClients) => Promise<T>,
): Promise<T> {
  const redis = createClient({
    url: urls.redisUrl,
    socket: { reconnectStrategy: false, connectTimeout: 10_000 },
  })
  // Keeps socket errors on the caller's own failure path instead of
  // crashing as an unhandled 'error' event.
  redis.on('error', onRedisError)
  const client = new pg.Client({
    connectionString: urls.databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  })
  // Both connects live inside the try: in a warm serverless instance a
  // rejected connect without the teardown would leak the other client's
  // socket across invocations (the scripts never noticed — their process
  // exits — but the shared helper serves both lifetimes).
  try {
    await redis.connect()
    await client.connect()
    return await fn({ redis, db: pgClientConn(client) })
  } finally {
    await client.end().catch(() => {})
    try {
      redis.destroy()
    } catch {
      // A client whose connect() rejected has nothing to tear down.
    }
  }
}

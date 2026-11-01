// The VEN-972 stage-5 cutover gate: `pnpm store:verify`. Reads the redis
// event keyspace and the Postgres store (both read-only — nothing is written
// or deleted) and reports whether pg holds everything the cutover deletes
// from redis, with every divergence classified. Exit code 0 means the
// audited event keyspace is safe to drop; 1 means genuine gaps remain (or a
// store is unreachable).
//
// Needs REDIS_URL and DATABASE_URL — on a machine with `vercel env pull`, or
// pasted for a one-off run. Honors REDIS_KEY_PREFIX and EVENT_MAX_AGE_DAYS
// the way the app does — and the horizon MUST match production's: a shorter
// local horizon reclassifies genuine gaps as "behind horizon (expected)",
// which is a false SAFE. The header line prints the resolved value; check it
// against the production env before trusting the verdict.
//
// Like scripts/db-migrate.ts, this deliberately imports only pure modules
// (db/parity.ts and its graph), not the app's store or db client — those
// carry the @tanstack/react-start/server-only marker, a bundler contract
// this plain-node script has no part in.
import pg from 'pg'
import { createClient } from 'redis'
import { verifyStoreParity } from '../src/lib/db/parity.ts'
import { pgClientConn } from '../src/lib/db/migrations.ts'
import { printReport } from './parity-report.ts'

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL
  const databaseUrl = process.env.DATABASE_URL
  if (!redisUrl || !databaseUrl) {
    console.error(
      'verify-store-parity: REDIS_URL and DATABASE_URL must both be set',
    )
    process.exitCode = 1
    return
  }
  // No reconnects and bounded connects on BOTH stores: a one-shot gate must
  // fail loudly, not retry or block forever — redis's default strategy keeps
  // connect() pending indefinitely, and pg's default connect timeout is
  // none. The error listener keeps socket errors on the script's own failure
  // path instead of crashing as an unhandled 'error' event.
  const redis = createClient({
    url: redisUrl,
    socket: { reconnectStrategy: false, connectTimeout: 10_000 },
  })
  redis.on('error', (err: unknown) => {
    console.error('verify-store-parity: redis error', err)
  })
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  })
  await redis.connect()
  try {
    await client.connect()
    const report = await verifyStoreParity({
      redis,
      db: pgClientConn(client),
      nowMs: Date.now(),
    })
    printReport(report)
    process.exitCode = report.safeToCutOver ? 0 : 1
  } finally {
    await client.end().catch(() => {})
    redis.destroy()
  }
}

main().catch((err: unknown) => {
  console.error('verify-store-parity: failed', err)
  process.exitCode = 1
})

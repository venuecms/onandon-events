// The VEN-972 store comparison: `pnpm store:verify`. Reads the redis event
// keyspace and the Postgres store (both read-only — nothing is written or
// deleted) and reports whether pg holds everything redis does, with every
// divergence classified. Exit code 0 means the audited event keyspace holds
// nothing pg lacks; 1 means genuine gaps remain (or a store is unreachable).
// The cutover it gated has run — redis's event keyspace was dropped
// 2026-11-01 — so this is now observability, not a gate.
//
// Needs REDIS_URL and DATABASE_URL — on a machine with `vercel env pull`, or
// pasted for a one-off run. Honors REDIS_KEY_PREFIX and EVENT_MAX_AGE_DAYS
// the way the app does — and the horizon MUST match production's: a shorter
// local horizon reclassifies genuine gaps as "behind horizon (expected)",
// which is a false SAFE. The header line prints the resolved value; check it
// against the production env before trusting the verdict. (The deployed
// /api/store/parity route runs this same gate with production's env by
// construction.)
//
// Like scripts/db-migrate.ts, this deliberately imports only pure modules
// (db/parity.ts, db/store-clients.ts and their graphs), not the app's store
// or db client — those carry the @tanstack/react-start/server-only marker, a
// bundler contract this plain-node script has no part in.
import { verifyStoreParity } from '../src/lib/db/parity.ts'
import { withOneShotStoreClients } from '../src/lib/db/store-clients.ts'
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
  const report = await withOneShotStoreClients(
    { redisUrl, databaseUrl },
    (err) => console.error('verify-store-parity: redis error', err),
    ({ redis, db }) => verifyStoreParity({ redis, db, nowMs: Date.now() }),
  )
  printReport(report)
  process.exitCode = report.safeToCutOver ? 0 : 1
}

main().catch((err: unknown) => {
  console.error('verify-store-parity: failed', err)
  process.exitCode = 1
})

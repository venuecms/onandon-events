// The VEN-972 stage-5 deletion: `pnpm store:drop`. Re-runs the parity gate
// and — only on a SAFE verdict and only with --yes — UNLINKs the audited
// redis event keyspace: event payloads, extras sidecars, the by-start order
// zset, the venue-presence hash. Nothing else: the known-repos set (the
// backfill walk still reads it), rsvp/post/activity user data, auth
// sessions, and the derived index families all stay (see db/drop.ts for
// why). Without --yes it is a dry run: the same verification, a printed
// plan, zero writes.
//
// Needs REDIS_URL and DATABASE_URL, same env contract as store:verify — and
// the same horizon warning: EVENT_MAX_AGE_DAYS must match production's or
// the embedded gate can pass vacuously. Exit 0 only when the run did what it
// was asked (verified + planned, or verified + dropped); 1 on a blocked
// verdict or any store error.
import pg from 'pg'
import { createClient } from 'redis'
import { dropEventKeyspace } from '../src/lib/db/drop.ts'
import { pgClientConn } from '../src/lib/db/migrations.ts'
import { printReport } from './parity-report.ts'

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL
  const databaseUrl = process.env.DATABASE_URL
  if (!redisUrl || !databaseUrl) {
    console.error(
      'drop-redis-event-keyspace: REDIS_URL and DATABASE_URL must both be set',
    )
    process.exitCode = 1
    return
  }
  const confirm = process.argv.includes('--yes')
  // Bounded connects and no reconnects, as in verify-store-parity.ts: a
  // one-shot operator script fails loudly instead of retrying into a store
  // it was about to delete from.
  const redis = createClient({
    url: redisUrl,
    socket: { reconnectStrategy: false, connectTimeout: 10_000 },
  })
  redis.on('error', (err: unknown) => {
    console.error('drop-redis-event-keyspace: redis error', err)
  })
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  })
  await redis.connect()
  try {
    await client.connect()
    const outcome = await dropEventKeyspace({
      redis,
      db: pgClientConn(client),
      nowMs: Date.now(),
      confirm,
    })
    printReport(outcome.report)
    console.log('')
    if (outcome.kind === 'refused') {
      console.log(
        'drop REFUSED — the gate must print SAFE before anything is deleted. Nothing was removed.',
      )
      process.exitCode = 1
      return
    }
    const { plan } = outcome
    console.log(
      `audited event keyspace: ${plan.events} event keys, ${plan.extras} extras keys, ` +
        `${plan.orderMembers} order-index members, ${plan.presenceFields} venue-presence fields`,
    )
    if (outcome.kind === 'dry-run') {
      console.log(
        'DRY RUN — nothing deleted. Re-run with --yes to drop the keyspace listed above.',
      )
      return
    }
    const { deleted } = outcome
    console.log(
      `dropped ${deleted.keys} keys, ${deleted.orderMembers} order-index members, ` +
        `${deleted.presenceFields} venue-presence fields. The dual-write mirror repopulates ` +
        `event keys until the redis leg is removed from store.ts; re-running this is safe.`,
    )
  } finally {
    await client.end().catch(() => {})
    redis.destroy()
  }
}

main().catch((err: unknown) => {
  console.error('drop-redis-event-keyspace: failed', err)
  process.exitCode = 1
})

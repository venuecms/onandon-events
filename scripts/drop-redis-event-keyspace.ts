// The VEN-972 stage-5 deletion: `pnpm store:drop`. Re-runs the parity gate
// and — only on a SAFE verdict (or with --accept-loss, which waives it and
// abandons the gate's redis-only events, extras, and presence fields; an
// empty events table still refuses) and only with --yes — UNLINKs the
// audited redis event keyspace: event payloads, extras sidecars, the
// by-start order zset, the venue-presence hash. Nothing else: the
// known-repos set (the backfill walk still reads it), rsvp/post/activity
// user data, auth sessions, and the derived index families all stay (see
// db/drop.ts for why). Without --yes it is a dry run: the same
// verification, a printed plan, zero writes.
//
// Needs REDIS_URL and DATABASE_URL, same env contract as store:verify — and
// the same horizon warning: EVENT_MAX_AGE_DAYS must match production's or
// the embedded gate can pass vacuously. Exit 0 only when the run did what
// it was asked (verified + planned, or verified-or-waived + dropped); 1 on
// a blocked verdict or any store error. A waived run exits 0 — the FORCED
// line in the output is the record that losses were accepted.
import { dropEventKeyspace } from '../src/lib/db/drop.ts'
import { withOneShotStoreClients } from '../src/lib/db/store-clients.ts'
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
  // --accept-loss, not --force: pnpm claims --force for itself, so an
  // unescaped `pnpm store:drop --yes --force` would silently waive nothing —
  // and the flag should say what it costs.
  const force = process.argv.includes('--accept-loss')
  const outcome = await withOneShotStoreClients(
    { redisUrl, databaseUrl },
    (err) => console.error('drop-redis-event-keyspace: redis error', err),
    ({ redis, db }) =>
      dropEventKeyspace({ redis, db, nowMs: Date.now(), confirm, force }),
  )
  printReport(outcome.report)
  console.log('')
  if (outcome.kind === 'refused') {
    console.log(
      'drop REFUSED — the gate must print SAFE before anything is deleted. ' +
        'Nothing was removed. (--accept-loss waives the gate and abandons the ' +
        'redis-only keys in the report above; an empty events table refuses even then.)',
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
    const rerun = force ? '--yes --accept-loss' : '--yes'
    console.log(
      `DRY RUN — nothing deleted. Re-run with ${rerun} to drop the keyspace listed above.`,
    )
    return
  }
  if (!outcome.report.safeToCutOver) {
    console.log(
      'FORCED past an UNSAFE gate — the redis-only keys in the report above are ' +
        'abandoned. Repos re-pull on their next walk only what their PDSes still ' +
        'hold; a repo that has not published since its last walk is rev-skipped ' +
        'until it does.',
    )
  }
  const { deleted } = outcome
  console.log(
    `dropped ${deleted.keys} keys, ${deleted.orderMembers} order-index members, ` +
      `${deleted.presenceFields} venue-presence fields. Postgres serves event reads ` +
      `and writes; redis receives no further event upserts. Re-running re-verifies ` +
      `before deleting anything new.`,
  )
}

main().catch((err: unknown) => {
  console.error('drop-redis-event-keyspace: failed', err)
  process.exitCode = 1
})

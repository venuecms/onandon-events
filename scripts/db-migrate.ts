// Applies the checked-in event-store migrations to the database DATABASE_URL
// points at: `pnpm db:migrate`. The runtime also migrates lazily on the first
// query after a deploy (src/lib/db/client.ts), so this script is for running
// migrations ahead of traffic — against a branch database, a local Postgres,
// or production before a cutover step.
//
// Deliberately imports only the pure migrations module, not the app client:
// the client carries the @tanstack/react-start/server-only marker, which is a
// bundler contract this plain-node script has no part in.
import pg from 'pg'
import { MIGRATIONS, runMigrations } from '../src/lib/db/migrations.ts'
import type { DbConn } from '../src/lib/db/migrations.ts'

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('db-migrate: DATABASE_URL is not set')
    process.exitCode = 1
    return
  }
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    // A single dedicated connection already satisfies the runner's pinning
    // requirement, so no withConn is needed.
    const conn: DbConn = {
      query: async (text, values) => client.query(text, values as unknown[]),
    }
    await runMigrations(conn)
    const { rows } = await conn.query<{ id: number; name: string }>(
      `select id, name from schema_migrations order by id`,
    )
    console.log(
      `db-migrate: ${rows.length}/${MIGRATIONS.length} migrations applied`,
    )
    for (const row of rows) console.log(`  ${row.id} ${row.name}`)
  } finally {
    await client.end()
  }
}

main().catch((err: unknown) => {
  console.error('db-migrate: failed', err)
  process.exitCode = 1
})

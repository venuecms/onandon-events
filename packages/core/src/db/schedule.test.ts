import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyMigration,
  applyMigrations,
  migrationFiles,
} from '../test/migrations.ts'
import { pgliteDb } from '../test/pglite.ts'

// The ingest schedule, applied from supabase/migrations/ like the rest of the
// schema. pg_cron and pg_net exist only on Supabase, so what is asserted here
// is the half that must hold everywhere: the store suites all run this
// directory through a PGlite that has neither extension, and a file that
// failed there would take every one of them down with it.

let lite: PGlite

beforeEach(() => {
  lite = new PGlite()
})

afterEach(async () => {
  await lite.close()
})

describe('the ingest schedule migration', () => {
  it('applies where pg_cron is unavailable, scheduling nothing', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ nspname: string }>(
      `select nspname from pg_namespace where nspname in ('cron', 'net')`,
    )

    expect(rows).toEqual([])
  })

  it('still defines the function the schedule runs', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'ops' order by p.proname`,
    )

    expect(rows.map((r) => r.proname)).toEqual(['trigger_ingest_replay'])
  })

  // Supabase serves `public` over PostgREST; a function anyone's anon key can
  // call is a 300s backend request anyone can start. `ops` is not an exposed
  // schema, and the grant every function is created with is given back.
  it('leaves nobody but its owner able to call it', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ public_execute: boolean }>(
      `select has_function_privilege('public', 'ops.trigger_ingest_replay()', 'execute')
         as public_execute`,
    )

    expect(rows[0].public_execute).toBe(false)
  })

  // This file alone, not the directory: the baseline deliberately refuses a
  // second application (schema.test.ts), which is what stops a push at the
  // live database from half-applying. This one has to survive being re-run,
  // because re-running it is the documented fix for a database whose role
  // could not schedule into `cron` on the first push.
  it('re-applies over a database that already has it', async () => {
    await applyMigrations(lite)
    const schedule = migrationFiles().filter((file) =>
      file.includes('ingest_replay_schedule'),
    )
    expect(schedule).toHaveLength(1)

    await expect(applyMigration(lite, schedule[0])).resolves.toBeUndefined()
  })
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyMigration,
  applyMigrations,
  migrationFiles,
} from '../test/migrations.ts'
import { pgliteDb } from '../test/pglite.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

const scheduleMigration = () => {
  const files = migrationFiles().filter((file) =>
    file.includes('ingest_replay_schedule'),
  )
  expect(files).toHaveLength(1)
  return readFileSync(
    resolve(REPO_ROOT, 'supabase/migrations', files[0]),
    'utf8',
  )
}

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

// The queries in apps/api/DEPLOY.md §0.1 are the only way anyone sees whether
// the ingest is running, and they are run by hand against the live database.
// A name this migration no longer uses still parses there: the query returns
// no rows, which reads exactly like a schedule that has stopped.
describe('the deploy doc that tells you to watch it', () => {
  const doc = () =>
    readFileSync(resolve(REPO_ROOT, 'apps/api/DEPLOY.md'), 'utf8')

  const uniq = (matches: Iterable<RegExpMatchArray>) => [
    ...new Set([...matches].map((match) => match[1])),
  ]

  it('calls only functions the migration defines', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'ops'`,
    )
    const defined = rows.map((row) => row.proname)

    const called = uniq(doc().matchAll(/\bops\.(\w+)\(/g))
    expect(called).not.toHaveLength(0)
    for (const name of called) {
      expect(defined).toContain(name)
    }
  })

  it('filters on the job name the migration schedules', () => {
    const scheduled = /cron\.schedule\(\s*'([^']+)'/.exec(scheduleMigration())
    expect(scheduled).not.toBeNull()

    const filtered = uniq(doc().matchAll(/jobname = '([^']+)'/g))
    expect(filtered).not.toHaveLength(0)
    for (const name of filtered) {
      expect(name).toBe(scheduled?.[1])
    }
  })

  // Vault is keyed by name and the function reads by name, so a secret created
  // under a name nothing reads is not an error anywhere — the job just goes on
  // raising that the secret is unset.
  it('names the Vault secrets the function reads', () => {
    const migration = scheduleMigration()

    const named = uniq(doc().matchAll(/'(ingest_[a-z_]+)'/g))
    expect(named).not.toHaveLength(0)
    for (const name of named) {
      expect(migration).toContain(`'${name}'`)
    }
  })
})

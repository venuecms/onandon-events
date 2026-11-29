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

  it('leaves nobody but its owner able to call it', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ public_execute: boolean }>(
      `select has_function_privilege('public', 'ops.trigger_ingest_replay()', 'execute')
         as public_execute`,
    )

    expect(rows[0].public_execute).toBe(false)
  })

  it('re-applies over a database that already has it', async () => {
    await applyMigrations(lite)
    const schedule = migrationFiles().filter((file) =>
      file.includes('ingest_replay_schedule'),
    )
    expect(schedule).toHaveLength(1)

    await expect(applyMigration(lite, schedule[0])).resolves.toBeUndefined()
  })
})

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

  it('names the Vault secrets the function reads', () => {
    const migration = scheduleMigration()

    const named = uniq(doc().matchAll(/'(ingest_[a-z_]+)'/g))
    expect(named).not.toHaveLength(0)
    for (const name of named) {
      expect(migration).toContain(`'${name}'`)
    }
  })
})

import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyMigration,
  applyMigrations,
  migrationFiles,
} from '../test/migrations.ts'
import { pgliteDb } from '../test/pglite.ts'

const MIGRATION = 'pgrst_no_exposed_schemas'

function migrationFile(): string {
  const files = migrationFiles().filter((file) => file.includes(MIGRATION))
  expect(files).toHaveLength(1)
  return files[0]
}

/** The `authenticator` role a Supabase project has and a bare Postgres does not. */
async function asSupabase(lite: PGlite): Promise<void> {
  await lite.exec(`create role authenticator noinherit login`)
}

/** `pgrst.db_schemas` as the role carries it, or null when unset. */
async function exposedSchemas(lite: PGlite): Promise<string | null> {
  const db = pgliteDb(lite)
  const { rows } = await db.query<{ rolconfig: Array<string> | null }>(
    `select rolconfig from pg_roles where rolname = 'authenticator'`,
  )
  const setting = (rows[0]?.rolconfig ?? []).find((entry) =>
    entry.startsWith('pgrst.db_schemas='),
  )
  return setting ? setting.slice('pgrst.db_schemas='.length) : null
}

// PostgREST's schema-cache query ends in `relnamespace = ANY($1::regnamespace[])`,
// where $1 is the exposed-schema list — so a name no schema has fails there,
// which is the error this migration exists to stop.
async function introspect(lite: PGlite, schema: string): Promise<string> {
  const res = await lite.query<{ resolved: string }>(
    `select $1::regnamespace::text as resolved`,
    [schema],
  )
  return res.rows[0].resolved
}

let lite: PGlite

beforeEach(() => {
  lite = new PGlite()
})

afterEach(async () => {
  await lite.close()
})

describe('the sentinel Supabase exposes when the Data API is off', () => {
  it('names a schema nothing created, so introspecting it errors', async () => {
    await expect(
      introspect(lite, 'pg_pgrst_no_exposed_schemas'),
    ).rejects.toMatchObject({ code: '3F000' })
  })
})

describe('the PostgREST exposed-schema migration', () => {
  // Every store suite applies this directory to a PGlite, which has no
  // `authenticator`; a file that failed there would take all of them down.
  it('applies to a database with no authenticator role, touching nothing', async () => {
    await applyMigrations(lite)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ nspname: string }>(
      `select nspname from pg_namespace where nspname = 'pgrst_no_exposed_schemas'`,
    )

    expect(rows).toEqual([])
  })

  it('exposes a schema that exists where the role does', async () => {
    await asSupabase(lite)
    await applyMigrations(lite)

    const exposed = await exposedSchemas(lite)
    expect(exposed).toBe('pgrst_no_exposed_schemas')
    // Through the cast, not a literal: renaming the schema in the migration
    // alone must not pass this.
    await expect(introspect(lite, exposed ?? '')).resolves.toBe(exposed)
  })

  it('exposes nothing in it', async () => {
    await asSupabase(lite)
    await applyMigrations(lite)
    const db = pgliteDb(lite)

    const { rows: relations } = await db.query<{ count: string }>(
      `select count(*)::text as count from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'pgrst_no_exposed_schemas'`,
    )
    expect(relations[0].count).toBe('0')

    const { rows: grants } = await db.query<{
      public_usage: boolean
      role_usage: boolean
    }>(
      `select has_schema_privilege('public', 'pgrst_no_exposed_schemas', 'usage') as public_usage,
              has_schema_privilege('authenticator', 'pgrst_no_exposed_schemas', 'usage') as role_usage`,
    )
    expect(grants[0].public_usage).toBe(false)
    expect(grants[0].role_usage).toBe(false)
  })

  // `db push` applies the directory on every production build, so a file that
  // works once stops the next deploy.
  it('re-applies over a database that already has it', async () => {
    await asSupabase(lite)
    await applyMigrations(lite)

    await expect(applyMigration(lite, migrationFile())).resolves.toBeUndefined()
    expect(await exposedSchemas(lite)).toBe('pgrst_no_exposed_schemas')
  })

  // Both statements can be the one refused, and either aborting the push would
  // stop this deploy and every one after it.
  it('survives a database where the role cannot be altered', async () => {
    await asSupabase(lite)
    await lite.exec(`create role pusher noinherit login createrole`)
    await lite.exec(`grant create on database postgres to pusher`)
    await lite.exec(`set role pusher`)

    await expect(applyMigration(lite, migrationFile())).resolves.toBeUndefined()

    await lite.exec(`reset role`)
    expect(await exposedSchemas(lite)).toBeNull()
  })

  it('survives a database where the schema cannot be created', async () => {
    await asSupabase(lite)
    await lite.exec(`create role pusher noinherit login`)
    await lite.exec(`set role pusher`)

    await expect(applyMigration(lite, migrationFile())).resolves.toBeUndefined()

    await lite.exec(`reset role`)
    const db = pgliteDb(lite)
    const { rows } = await db.query<{ nspname: string }>(
      `select nspname from pg_namespace where nspname = 'pgrst_no_exposed_schemas'`,
    )
    expect(rows).toEqual([])
  })

  it('notifies PostgREST rather than waiting for its next restart', async () => {
    await asSupabase(lite)
    const delivered: Array<string> = []
    await lite.listen('pgrst', (payload) => {
      delivered.push(payload)
    })

    await applyMigration(lite, migrationFile())

    expect(delivered).toEqual([''])
  })
})

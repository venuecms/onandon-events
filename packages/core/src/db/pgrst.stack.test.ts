import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  startSupabaseStack,
  stopSupabaseStack,
} from '../test/supabase-stack.ts'
import type { SupabaseStack } from '../test/supabase-stack.ts'

// The half of pgrst.test.ts no PGlite can answer. `authenticator` and `anon`
// are roles the server ships with, not the schema, and the migration's one
// real risk is a privilege: `db push` connects as `postgres`, which on a
// Supabase project is not a superuser and does not own the role it alters.
// A PGlite standing in for that is a superuser and would say yes regardless.
//
// `.stack.test.ts`, so `pnpm test` leaves it out and `pnpm test:stack` runs it.

let stack: SupabaseStack
let db: Client

describe('the PostgREST exposed-schema migration on a real supabase', () => {
  beforeAll(async () => {
    stack = startSupabaseStack()
    db = new Client({ connectionString: stack.databaseUrl })
    await db.connect()
  })

  afterAll(async () => {
    try {
      await db.end()
    } finally {
      stopSupabaseStack()
    }
  })

  // The premise of the privilege question, asserted so that a local stack
  // quietly handing `postgres` superuser would not pass the test below.
  it('pushed as a role that is no superuser', async () => {
    const { rows } = await db.query<{
      current: string
      rolsuper: boolean
    }>(
      `select current_user as current, rolsuper
         from pg_roles where rolname = current_user`,
    )

    expect(rows[0].current).toBe('postgres')
    expect(rows[0].rolsuper).toBe(false)
  })

  it('set pgrst.db_schemas on a role it does not own', async () => {
    const { rows } = await db.query<{ rolconfig: Array<string> | null }>(
      `select rolconfig from pg_roles where rolname = 'authenticator'`,
    )

    expect(rows[0].rolconfig).toContain(
      'pgrst.db_schemas=pgrst_no_exposed_schemas',
    )
  })

  it('exposes a schema PostgREST can introspect', async () => {
    const { rows } = await db.query<{ resolved: string }>(
      `select 'pgrst_no_exposed_schemas'::regnamespace::text as resolved`,
    )

    expect(rows[0].resolved).toBe('pgrst_no_exposed_schemas')
  })

  // `anon` is the role a holder of the project's anon key arrives as, so this
  // is the one place the "reaches nothing" claim can be made against the role
  // that would do the reaching.
  it('exposes nothing to the anon key', async () => {
    const { rows } = await db.query<{
      relations: string
      anon_usage: boolean
      public_usage: boolean
    }>(
      `select (select count(*)::text from pg_class c
                 join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'pgrst_no_exposed_schemas') as relations,
              has_schema_privilege('anon', 'pgrst_no_exposed_schemas', 'usage') as anon_usage,
              has_schema_privilege('public', 'pgrst_no_exposed_schemas', 'usage') as public_usage`,
    )

    expect(rows[0].relations).toBe('0')
    expect(rows[0].anon_usage).toBe(false)
    expect(rows[0].public_usage).toBe(false)
  })
})

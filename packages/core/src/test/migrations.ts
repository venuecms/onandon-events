import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'

// The checked-in Supabase migrations, applied to a PGlite. Every store suite
// builds its schema through here rather than from a copy of the DDL, so what
// `supabase db push` ships is what the tests ran against — the one way to keep
// a schema nobody applies in-process from drifting out from under them.
//
// Reaching out of the package for them is deliberate: `supabase/` sits at the
// repo root because that is where the CLI and anyone linking the project will
// look, and a second copy inside core would be the drift this exists to stop.

const MIGRATIONS_DIR = resolve(
  import.meta.dirname,
  '../../../../supabase/migrations',
)

/** Names only, in the order the CLI applies them. */
export function migrationFiles(): Array<string> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  if (files.length === 0) {
    throw new Error(`no migrations found in ${MIGRATIONS_DIR}`)
  }
  return files
}

/**
 * One file, as the CLI applies it. Splitting a file into statements would take
 * a SQL parser to be right about `$$` bodies, and exec's implicit transaction
 * is the same all-or-nothing the CLI gives.
 */
export async function applyMigration(
  instance: PGlite,
  file: string,
): Promise<void> {
  await instance.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
}

export async function applyMigrations(instance: PGlite): Promise<void> {
  for (const file of migrationFiles()) {
    await applyMigration(instance, file)
  }
}

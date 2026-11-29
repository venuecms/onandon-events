import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'

// Store suites build their schema from the checked-in migrations, never a
// copy of the DDL, so tests run what `supabase db push` ships.

const MIGRATIONS_DIR = resolve(
  import.meta.dirname,
  '../../../../supabase/migrations',
)

export function migrationFiles(): Array<string> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  if (files.length === 0) {
    throw new Error(`no migrations found in ${MIGRATIONS_DIR}`)
  }
  return files
}

/** Whole-file exec: splitting statements would need a parser that understands `$$` bodies. */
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

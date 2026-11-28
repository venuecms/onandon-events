import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './workspace-layout'
import { migrationFiles } from '../packages/core/src/test/migrations'

// `supabase db push` is the only thing that changes the schema now, and it
// reads this one directory. What it does with a file it does not recognise is
// the hazard: a name whose leading digits it cannot parse as a version is
// skipped, with no error and no record, so the push reports success and the
// column is simply missing. These assertions are what stands between that and
// a deploy.

/** Every line matching, or '' — git grep exits 1 on no match. */
function grep(pattern: string, pathspecs: Array<string>): string {
  try {
    return execFileSync(
      'git',
      ['grep', '-niE', '-e', pattern, '--', ...pathspecs],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    ).trim()
  } catch (err) {
    const status = (err as { status?: number }).status
    if (status === 1) return ''
    throw err
  }
}

describe('supabase project', () => {
  it('is a project the CLI will recognise from the repo root', () => {
    const config = resolve(REPO_ROOT, 'supabase/config.toml')
    expect(existsSync(config)).toBe(true)
    expect(readFileSync(config, 'utf8')).toMatch(/^project_id = ".+"$/m)
  })
})

describe('supabase migrations', () => {
  const files = migrationFiles()

  it('holds the schema the store reads', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s is named the way the CLI parses a version', (file) => {
    expect(file).toMatch(/^\d{14}_[a-z0-9_-]+\.sql$/)
  })

  it('gives every migration its own version', () => {
    const versions = files.map((file) => file.slice(0, 14))
    expect(new Set(versions).size).toBe(versions.length)
  })

  it('applies them in name order, which is version order', () => {
    expect([...files].sort()).toEqual(files)
  })
})

describe('the schema', () => {
  // The runtime stopped migrating when Supabase took the job over, so DDL in
  // a package is a second source of truth — and whichever one loses is the one
  // nobody pushed.
  it('is defined nowhere but in a migration', () => {
    const hits = grep('create +(table|index|extension)', [
      'apps/*.ts',
      'apps/*.tsx',
      'packages/*.ts',
    ])
    expect(hits).toBe('')
  })
})

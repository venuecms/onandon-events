import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, readManifest } from './workspace-layout'
import { migrationFiles } from '../packages/core/src/test/migrations'

// git grep exits 1 on no match.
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

const DDL =
  /\b(create\s+([a-z]+\s+)*(table|index|extension|schema|type)|alter\s+table)\b/i

// git grep -E is POSIX ERE, where `\s` and `\b` match nothing; DDL (a JS regex) decides.
const COARSE = '(create|alter)[[:space:]]'

function ddlInCode(pathspecs: Array<string>): Array<string> {
  return grep(COARSE, pathspecs)
    .split('\n')
    .filter(Boolean)
    .filter((hit) => {
      const [, , ...rest] = hit.split(':')
      const code = rest
        .join(':')
        .replace(/\/\/.*$/, '')
        .replace(/^\s*(\*|--).*$/, '')
      return DDL.test(code)
    })
}

function workspaceStackName(): string {
  return (readManifest('.').name ?? '').replace(/^@/, '').replace(/\//g, '-')
}

describe('supabase project', () => {
  it('is a project the CLI will recognise from the repo root', () => {
    const config = resolve(REPO_ROOT, 'supabase/config.toml')
    expect(existsSync(config)).toBe(true)
    expect(readFileSync(config, 'utf8')).toMatch(/^project_id = ".+"$/m)
  })

  it('names the stack after the workspace', () => {
    const config = readFileSync(
      resolve(REPO_ROOT, 'supabase/config.toml'),
      'utf8',
    )
    expect(/^project_id = "(.+)"$/m.exec(config)?.[1]).toBe(
      workspaceStackName(),
    )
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
  it('is defined nowhere but in a migration', () => {
    expect(ddlInCode(['apps/*.ts', 'apps/*.tsx', 'packages/*.ts'])).toEqual([])
  })

  it('is found by the pattern that guard searches with', () => {
    expect(ddlInCode(['supabase/migrations/*.sql']).length).toBeGreaterThan(10)
  })
})

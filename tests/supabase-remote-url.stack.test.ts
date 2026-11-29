import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CLI, planMigration } from '../apps/api/src/migrate.ts'

const PASSWORD = 'not-a-real-password'
// Port 1 refuses immediately.
const NOWHERE = `postgresql://postgres:${PASSWORD}@127.0.0.1:1/postgres`

function push(args: ReadonlyArray<string>): string {
  const home = mkdtempSync(join(tmpdir(), 'supabase-home-'))
  try {
    return execFileSync(CLI, [...args], {
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
      // Not a cleared env: the CLI needs PATH and a writable HOME.
      env: {
        ...process.env,
        HOME: home,
        SUPABASE_ACCESS_TOKEN: '',
        SUPABASE_DB_PASSWORD: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string }
    return `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`
  }
}

function argv(): ReadonlyArray<string> {
  const plan = planMigration({
    VERCEL_ENV: 'production',
    DATABASE_URL: NOWHERE,
  })
  if (plan.action !== 'push') throw new Error(`not a push: ${plan.reason}`)
  return plan.argv
}

describe('pushing to a database URL', () => {
  let output = ''
  beforeAll(() => {
    output = push(argv())
  })

  it('takes the URL as the target rather than a project', () => {
    expect(output).toContain('"kind":"db-url"')
    expect(output).toContain('127.0.0.1')
  })

  it('gets as far as the connection with no account credentials at all', () => {
    expect(output).toContain('DbConnectError')
    expect(output).toContain('ECONNREFUSED')
  })

  it('asks for no token, no login and no linked project', () => {
    expect(output).not.toMatch(/access token/i)
    expect(output).not.toMatch(/supabase login/i)
    expect(output).not.toMatch(/\blink\b.*project|project.*\blink\b/i)
  })

  it('prints the target without the password', () => {
    expect(output).not.toContain(PASSWORD)
  })
})

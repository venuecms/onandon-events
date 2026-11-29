import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CLI, planMigration } from '../apps/api/src/migrate.ts'

// The deploy rests on one claim about the CLI: `db push --remote=<url>` takes
// a connection string as its whole credential, so a Vercel build needs no
// Supabase access token, no project ref and no `link`. If that is wrong — if
// the flag only names a project, or a URL target still reaches for the
// account — then the build fails the first time it matters, on the one deploy
// nobody can rehearse.
//
// So it is asserted against the pinned binary, with the real argv the build
// would run and a database that is not there: whether it can connect is not
// the question, whether it tries is. A credential store cannot leak in
// either, because HOME is an empty directory for the length of the call.
//
// Here rather than in the default suite because `pnpm test` is hermetic and
// needs nothing installed, and this needs the CLI (`pnpm test:stack`).

const PASSWORD = 'not-a-real-password'
/** Port 1 refuses immediately, so the assertion is about reaching a socket. */
const NOWHERE = `postgresql://postgres:${PASSWORD}@127.0.0.1:1/postgres`

/** The CLI's combined output, however it exits. */
function push(args: ReadonlyArray<string>): string {
  const home = mkdtempSync(join(tmpdir(), 'supabase-home-'))
  try {
    return execFileSync(CLI, [...args], {
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
      // Not `env:` with a cleared object — the CLI needs PATH and a writable
      // HOME, which is also what makes an empty one proof of anything.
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

  // The failures that would mean the credential matters after all: each is a
  // thing the CLI says when it wants an account rather than a database.
  it('asks for no token, no login and no linked project', () => {
    expect(output).not.toMatch(/access token/i)
    expect(output).not.toMatch(/supabase login/i)
    expect(output).not.toMatch(/\blink\b.*project|project.*\blink\b/i)
  })

  // It prints the host and port it dialled, which is what makes a build log
  // useful, and the password is in the same string it was given.
  it('prints the target without the password', () => {
    expect(output).not.toContain(PASSWORD)
  })
})

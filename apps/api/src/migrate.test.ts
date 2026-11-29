import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateOnDeploy, planMigration, redactDatabaseUrl } from './migrate.ts'
import { PACKAGE_DIR, WORKDIR } from './paths.ts'

const PASSWORD = 's3cr3t-pw'
const DIRECT = `postgresql://postgres:${PASSWORD}@db.abcdefgh.supabase.co:5432/postgres`
const SESSION_POOLER = `postgresql://postgres.abcdefgh:${PASSWORD}@aws-1-eu-north-1.pooler.supabase.com:5432/postgres`
const TRANSACTION_POOLER = `postgresql://postgres.abcdefgh:${PASSWORD}@aws-1-eu-north-1.pooler.supabase.com:6543/postgres`

function logger() {
  const lines: Array<string> = []
  return {
    lines,
    log: (message: string) => lines.push(message),
    fail: (message: string) => lines.push(message),
    output: () => lines.join('\n'),
  }
}

function spy() {
  const calls: Array<ReadonlyArray<string>> = []
  return { calls, run: (argv: ReadonlyArray<string>) => void calls.push(argv) }
}

describe('when the build migrates', () => {
  it('pushes on a production build', () => {
    const plan = planMigration({
      DEPLOY_ENV: 'production',
      DATABASE_URL: DIRECT,
    })

    expect(plan.action).toBe('push')
  })

  it('accepts the platform variable as the fallback core does', () => {
    expect(
      planMigration({ VERCEL_ENV: 'production', DATABASE_URL: DIRECT }).action,
    ).toBe('push')
  })

  it('pushes only where every variable that is set says production', () => {
    const skips = [
      { DEPLOY_ENV: 'preview', VERCEL_ENV: 'production' },
      { DEPLOY_ENV: 'production', VERCEL_ENV: 'preview' },
    ].map(
      (deployment) =>
        planMigration({ ...deployment, DATABASE_URL: DIRECT }).action,
    )

    expect(skips).toEqual(['skip', 'skip'])
    expect(
      planMigration({
        DEPLOY_ENV: 'production',
        VERCEL_ENV: 'production',
        DATABASE_URL: DIRECT,
      }).action,
    ).toBe('push')
  })

  it('leaves a preview build alone', () => {
    const plan = planMigration({ DEPLOY_ENV: 'preview', DATABASE_URL: DIRECT })

    expect(plan.action).toBe('skip')
    expect(plan.reason).toContain('preview')
  })

  it('leaves a development build alone', () => {
    expect(
      planMigration({ DEPLOY_ENV: 'development', DATABASE_URL: DIRECT }).action,
    ).toBe('skip')
  })

  it('does nothing where no deployment variable is set', () => {
    const plan = planMigration({ DATABASE_URL: DIRECT })

    expect(plan.action).toBe('skip')
    expect(plan.reason).toContain('DEPLOY_ENV')
  })

  it('treats a blank value as naming no deployment', () => {
    expect(
      planMigration({ DEPLOY_ENV: '  ', DATABASE_URL: DIRECT }).action,
    ).toBe('skip')
  })
})

describe('whose build it is', () => {
  const WEB = resolve(WORKDIR, 'apps/web')
  const PRODUCTION = { DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }

  it('refuses a production build running from another app', () => {
    const plan = planMigration(PRODUCTION, WEB)

    expect(plan.action).toBe('refuse')
    expect(plan.reason).toContain('apps/api')
  })

  it('pushes from the api package, which is where its build command runs', () => {
    expect(planMigration(PRODUCTION, PACKAGE_DIR).action).toBe('push')
  })

  it('refuses a production build running from the workspace root', () => {
    expect(planMigration(PRODUCTION, WORKDIR).action).toBe('refuse')
  })

  it('skips rather than refuses off a deployment, wherever it is run from', () => {
    expect(planMigration({ DATABASE_URL: DIRECT }, WEB).action).toBe('skip')
  })

  it('takes the directory the build actually runs in', () => {
    const push = spy()
    const out = logger()
    const previous = process.cwd()

    process.chdir(WEB)
    try {
      expect(
        migrateOnDeploy({
          env: PRODUCTION,
          run: push.run,
          log: out.log,
          fail: out.fail,
        }),
      ).toBe(1)
    } finally {
      process.chdir(previous)
    }

    expect(push.calls).toEqual([])
    expect(out.output()).toContain('apps/api')
  })
})

describe('the command it runs', () => {
  function argv(env: Record<string, string>): ReadonlyArray<string> {
    const plan = planMigration(env)
    if (plan.action !== 'push') throw new Error(`not a push: ${plan.reason}`)
    return plan.argv
  }

  it('names the database as a remote URL, so no project ref or access token is needed', () => {
    expect(argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT })).toEqual([
      'db',
      'push',
      `--remote=${DIRECT}`,
      '--yes',
      '--skip-vault',
      '--workdir',
      WORKDIR,
    ])
  })

  it('passes the connection string as a single argument', () => {
    expect(
      argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }).filter((part) =>
        part.includes(PASSWORD),
      ),
    ).toEqual([`--remote=${DIRECT}`])
  })

  it('points the CLI at the directory that holds supabase/', () => {
    expect(existsSync(resolve(WORKDIR, 'supabase/config.toml'))).toBe(true)
    expect(existsSync(resolve(WORKDIR, 'supabase/migrations'))).toBe(true)
  })

  it('applies the migrations rather than printing them', () => {
    expect(
      argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }),
    ).not.toContain('--dry-run')
  })

  it('answers the prompt it would otherwise wait on', () => {
    expect(argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT })).toContain(
      '--yes',
    )
  })

  it('leaves the vault alone', () => {
    expect(argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT })).toContain(
      '--skip-vault',
    )
  })

  it('does not reach past the migration history', () => {
    expect(
      argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }),
    ).not.toContain('--include-all')
  })
})

describe('what it refuses to build against', () => {
  function refusal(env: Record<string, string>): string {
    const plan = planMigration(env)
    expect(plan.action).toBe('refuse')
    return plan.reason
  }

  it('refuses a production build with no database at all', () => {
    expect(refusal({ DEPLOY_ENV: 'production' })).toContain('DATABASE_URL')
  })

  it('refuses a DATABASE_URL set to whitespace', () => {
    expect(
      refusal({ DEPLOY_ENV: 'production', DATABASE_URL: '   ' }),
    ).toContain('DATABASE_URL')
  })

  it('refuses something that is not a Postgres connection string', () => {
    const reason = refusal({
      DEPLOY_ENV: 'production',
      DATABASE_URL: 'https://abcdefgh.supabase.co/rest/v1',
    })

    expect(reason).toContain('https:')
    expect(reason.toLowerCase()).toContain('postgres')
  })

  it('refuses a value that is no URL at all', () => {
    expect(
      refusal({ DEPLOY_ENV: 'production', DATABASE_URL: 'postgresql://' }),
    ).toBeTruthy()
  })

  it('refuses the transaction pooler, by its port', () => {
    const reason = refusal({
      DEPLOY_ENV: 'production',
      DATABASE_URL: TRANSACTION_POOLER,
    })

    expect(reason).toContain('6543')
    expect(reason).toContain('MIGRATION_DATABASE_URL')
  })

  it('refuses a pooled URL that says so in a parameter', () => {
    expect(
      refusal({
        DEPLOY_ENV: 'production',
        DATABASE_URL: `${DIRECT}?pgbouncer=true`,
      }),
    ).toContain('MIGRATION_DATABASE_URL')
  })

  it('takes the session pooler, which holds a session', () => {
    expect(
      planMigration({ DEPLOY_ENV: 'production', DATABASE_URL: SESSION_POOLER })
        .action,
    ).toBe('push')
  })

  it('migrates through MIGRATION_DATABASE_URL in preference, unchecked', () => {
    const plan = planMigration({
      DEPLOY_ENV: 'production',
      DATABASE_URL: TRANSACTION_POOLER,
      MIGRATION_DATABASE_URL: DIRECT,
    })

    expect(plan.action).toBe('push')
    if (plan.action !== 'push') return
    expect(plan.argv).toContain(`--remote=${DIRECT}`)
  })

  it('falls back to DATABASE_URL when the override is set but empty', () => {
    expect(
      planMigration({
        DEPLOY_ENV: 'production',
        DATABASE_URL: DIRECT,
        MIGRATION_DATABASE_URL: '  ',
      }).action,
    ).toBe('push')
  })
})

describe('what reaches the build log', () => {
  it('says which database it is pushing to without the password', () => {
    const plan = planMigration({
      DEPLOY_ENV: 'production',
      DATABASE_URL: DIRECT,
    })

    expect(plan.action).toBe('push')
    if (plan.action !== 'push') return
    expect(plan.target).toBe(
      'postgresql://postgres:***@db.abcdefgh.supabase.co:5432/postgres',
    )
    expect(plan.reason).not.toContain(PASSWORD)
  })

  it('keeps the password out of a refusal too', () => {
    const plan = planMigration({
      DEPLOY_ENV: 'production',
      DATABASE_URL: TRANSACTION_POOLER,
    })

    expect(plan.reason).not.toContain(PASSWORD)
  })

  it('redacts a password without dropping the database it names', () => {
    expect(redactDatabaseUrl(DIRECT)).toBe(
      'postgresql://postgres:***@db.abcdefgh.supabase.co:5432/postgres',
    )
  })

  it('drops the parameters rather than deciding which are secret', () => {
    expect(redactDatabaseUrl(`${DIRECT}?options=-csearch_path%3Dx`)).toBe(
      'postgresql://postgres:***@db.abcdefgh.supabase.co:5432/postgres',
    )
  })

  it('echoes nothing of a value it could not parse', () => {
    expect(redactDatabaseUrl('postgresql://user:hunter2@')).not.toContain(
      'hunter2',
    )
  })
})

describe('running the step', () => {
  it('returns success and runs nothing when it skips', () => {
    const push = spy()
    const out = logger()

    const code = migrateOnDeploy({
      env: { DEPLOY_ENV: 'preview', DATABASE_URL: DIRECT },
      cwd: PACKAGE_DIR,
      run: push.run,
      log: out.log,
      fail: out.fail,
    })

    expect(code).toBe(0)
    expect(push.calls).toEqual([])
    expect(out.output()).toContain('preview')
  })

  it('runs the push and succeeds', () => {
    const push = spy()
    const out = logger()

    const code = migrateOnDeploy({
      env: { DEPLOY_ENV: 'production', DATABASE_URL: DIRECT },
      cwd: PACKAGE_DIR,
      run: push.run,
      log: out.log,
      fail: out.fail,
    })

    expect(code).toBe(0)
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0]).toContain(`--remote=${DIRECT}`)
    expect(out.output()).not.toContain(PASSWORD)
  })

  it('fails the build when it refuses, without running anything', () => {
    const push = spy()
    const out = logger()

    const code = migrateOnDeploy({
      env: { DEPLOY_ENV: 'production' },
      cwd: PACKAGE_DIR,
      run: push.run,
      log: out.log,
      fail: out.fail,
    })

    expect(code).toBe(1)
    expect(push.calls).toEqual([])
  })

  it('fails the build when the push fails, and prints no password doing it', () => {
    const out = logger()

    const code = migrateOnDeploy({
      env: { DEPLOY_ENV: 'production', DATABASE_URL: DIRECT },
      cwd: PACKAGE_DIR,
      run: () => {
        throw new Error(
          `Command failed: supabase db push --remote=${DIRECT} --yes`,
        )
      },
      log: out.log,
      fail: out.fail,
    })

    expect(code).toBe(1)
    expect(out.output()).not.toContain(PASSWORD)
    expect(out.output()).toContain('db.abcdefgh.supabase.co')
  })
})

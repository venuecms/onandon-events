import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateOnDeploy, planMigration, redactDatabaseUrl } from './migrate.ts'
import { PACKAGE_DIR, WORKDIR } from './paths.ts'

// The schema is applied by this service's own production build. Every
// assertion here is a way that can fail while the deployment goes Ready:
// a build that skips the push and serves a database missing the column, a
// build that pushes from a preview at a moment of its own choosing, or a
// password in a build log.

const PASSWORD = 's3cr3t-pw'
const DIRECT = `postgresql://postgres:${PASSWORD}@db.abcdefgh.supabase.co:5432/postgres`
const SESSION_POOLER = `postgresql://postgres.abcdefgh:${PASSWORD}@aws-1-eu-north-1.pooler.supabase.com:5432/postgres`
const TRANSACTION_POOLER = `postgresql://postgres.abcdefgh:${PASSWORD}@aws-1-eu-north-1.pooler.supabase.com:6543/postgres`

/** A recorder for everything the step would print into the build log. */
function logger() {
  const lines: Array<string> = []
  return {
    lines,
    log: (message: string) => lines.push(message),
    fail: (message: string) => lines.push(message),
    /** Every line as one string, which is what a reader greps. */
    output: () => lines.join('\n'),
  }
}

/** A push that must not happen, and the calls it would have made. */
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

  // The variable a host sets itself, which is what the deployed project has
  // always run on. Core resolves the pair in one place and this reads it from
  // there, so a build step and the process it deploys cannot disagree about
  // which deployment they are.
  it('accepts the platform variable as the fallback core does', () => {
    expect(
      planMigration({ VERCEL_ENV: 'production', DATABASE_URL: DIRECT }).action,
    ).toBe('push')
  })

  // Both variables, and they have to agree. Either disagreement is a real
  // arrangement: `DEPLOY_ENV=production` on a preview is how a preview is told
  // to share production's redis namespace, and it must not thereby push an
  // unreviewed branch's schema to the one database every environment shares.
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

  // A preview deployment points at the same database as production — there is
  // one Supabase project, not one per branch — so a preview that pushed would
  // apply a migration from an unreviewed branch to the live store, at whatever
  // moment someone opened a PR.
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

  // The same file runs from a checkout, and a developer with DATABASE_URL set
  // is pointed at a real database. Nothing but a deployment that says it is
  // production may push, so an environment naming none must do nothing.
  it('does nothing where no deployment variable is set', () => {
    const plan = planMigration({ DATABASE_URL: DIRECT })

    expect(plan.action).toBe('skip')
    expect(plan.reason).toContain('DEPLOY_ENV')
  })

  // A host can set the variable to the empty string, and that has to stay a
  // skip rather than reaching the URL.
  it('treats a blank value as naming no deployment', () => {
    expect(
      planMigration({ DEPLOY_ENV: '  ', DATABASE_URL: DIRECT }).action,
    ).toBe('skip')
  })
})

describe('whose build it is', () => {
  const WEB = resolve(WORKDIR, 'apps/web')
  const PRODUCTION = { DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }

  // Both deployable apps carry a `DATABASE_URL`, under that name, and they are
  // different databases. A deploy builds from the directory it is rooted at,
  // so the directory this runs in is which build it is — and a push from the
  // web app's would apply this schema to the store that app serves.
  // Nothing wires it there (`tests/supabase-deploy.test.ts` guards the scripts
  // and both vercel.json files); this is what it costs to be sure.
  it('refuses a production build running from another app', () => {
    const plan = planMigration(PRODUCTION, WEB)

    expect(plan.action).toBe('refuse')
    expect(plan.reason).toContain('apps/api')
  })

  it('pushes from the api package, which is where its build command runs', () => {
    expect(planMigration(PRODUCTION, PACKAGE_DIR).action).toBe('push')
  })

  // Not even the workspace root, which is some other project's root directory
  // if it is anyone's — and that project has a DATABASE_URL of its own.
  it('refuses a production build running from the workspace root', () => {
    expect(planMigration(PRODUCTION, WORKDIR).action).toBe('refuse')
  })

  // A checkout is not a deployment: this file run by hand from anywhere has to
  // stay the silent no-op it already is, rather than becoming a failure that
  // reads as something being wrong.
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

  // `db push` targets the **local** stack by default in this CLI, so without
  // `--remote` the step either fails for want of one or, on a machine that has
  // one, applies the schema there and reports success.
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

  // One argv entry, never a shell string: a password with a space or a `$` in
  // it would otherwise be split or expanded, and the push would connect as
  // something else or not at all.
  it('passes the connection string as a single argument', () => {
    expect(
      argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }).filter((part) =>
        part.includes(PASSWORD),
      ),
    ).toEqual([`--remote=${DIRECT}`])
  })

  // The CLI reads `supabase/config.toml` from the directory it is given, with
  // no search upward, and the build's cwd is `apps/api`.
  it('points the CLI at the directory that holds supabase/', () => {
    expect(existsSync(resolve(WORKDIR, 'supabase/config.toml'))).toBe(true)
    expect(existsSync(resolve(WORKDIR, 'supabase/migrations'))).toBe(true)
  })

  // The failure this file exists for: a step that prints what it would do,
  // goes green, and applies nothing.
  it('applies the migrations rather than printing them', () => {
    expect(
      argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT }),
    ).not.toContain('--dry-run')
  })

  // Hosted changes prompt, and a prompt in a build is a hung build.
  it('answers the prompt it would otherwise wait on', () => {
    expect(argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT })).toContain(
      '--yes',
    )
  })

  // The schedule's API origin and cron secret are Vault secrets created by
  // hand per database (DEPLOY.md §0.1). `db push` syncs Vault from
  // config.toml unless told not to, and config.toml declares none — so
  // without this flag a push is one upstream default away from clearing the
  // two secrets the ingest reads.
  it('leaves the vault alone', () => {
    expect(argv({ DEPLOY_ENV: 'production', DATABASE_URL: DIRECT })).toContain(
      '--skip-vault',
    )
  })

  // `--include-all` applies every migration the history table does not list,
  // out of order. A repaired history is a hand operation, not something a
  // build decides.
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

  // Failing the build is the point: a production API with no DATABASE_URL
  // serves nothing anyway, and a build that skipped quietly would deploy a
  // service reporting an empty feed.
  it('refuses a production build with no database at all', () => {
    expect(refusal({ DEPLOY_ENV: 'production' })).toContain('DATABASE_URL')
  })

  it('refuses a DATABASE_URL set to whitespace', () => {
    expect(
      refusal({ DEPLOY_ENV: 'production', DATABASE_URL: '   ' }),
    ).toContain('DATABASE_URL')
  })

  // Supabase's connect dialog offers three strings, and the keys it hands out
  // on the same page are URLs too — a REST endpoint or a JWKS URL pasted in
  // here would otherwise reach the CLI and fail in its own words.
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

  // Supabase recommends the transaction pooler for a serverless runtime, so
  // it is the string most likely to be in DATABASE_URL — and it is the one
  // port migrations must not go through: pgbouncer's transaction mode hands
  // each statement whatever connection is free, so a migration's session
  // state and its advisory lock do not survive it. The CLI's own failure
  // against it is a Postgres error about prepared statements, which names
  // nothing about pooling.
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

  // The override is the escape hatch, so it is taken as given: whoever sets a
  // variable named for migrations has decided what migrations connect
  // through, and a refusal with no way around it is a project that cannot
  // deploy.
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
  // Vercel's build logs are readable by everyone on the team, and on a
  // project with public deployment logs by everyone. The connection string is
  // the database's password.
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

  // Query parameters are where a connection string's less-standard secrets
  // live, so none of them are echoed; the port and the pooling flag are
  // reported by the refusal that reads them.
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

  // `execFileSync` puts the whole command line in the message of what it
  // throws, `--remote=` and password included. Reporting the error is how
  // that ends up in the log of a failed build, which is the build someone
  // then shares.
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

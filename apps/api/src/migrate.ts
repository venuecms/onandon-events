import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEPLOY_ENV_VARIABLES,
  isProductionDeploy,
  resolveDeployEnv,
} from '@onandon/events-core/config'
import { PACKAGE_DIR, WORKDIR } from './paths.ts'

// The only migrator, and production builds only: every environment shares one Supabase project, so a
// preview push would apply an unreviewed branch's schema to the live store. `--remote=<url>` makes
// DATABASE_URL the whole credential (`tests/supabase-remote-url.stack.test.ts`).

/** The pinned CLI, from the workspace root, so a build that skipped root devDependencies fails here by name. */
export const CLI = resolve(WORKDIR, 'node_modules/.bin/supabase')

/** Variables this step reads. Each one is in `apps/api/DEPLOY.md`. */
export const MIGRATION_URL_VARIABLE = 'MIGRATION_DATABASE_URL'
export const DATABASE_URL_VARIABLE = 'DATABASE_URL'

/** Supavisor's transaction-mode port; its session mode is 5432, like Postgres. */
const TRANSACTION_POOLER_PORT = '6543'

const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:'])

/** Enough of a budget for a cold CLI and a long migration, not for a hang. */
const PUSH_TIMEOUT_MS = 300_000

type Env = Readonly<Partial<Record<string, string>>>

export type MigrationPlan =
  | { readonly action: 'skip'; readonly reason: string }
  | { readonly action: 'refuse'; readonly reason: string }
  | {
      readonly action: 'push'
      readonly reason: string
      /** Password redacted: the only form fit to log. */
      readonly target: string
      readonly argv: ReadonlyArray<string>
    }

/** Parameters are dropped wholesale rather than sorted into secret and not. */
export function redactDatabaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return '<unparseable connection string>'
  }
  const auth = url.username
    ? `${url.username}${url.password ? ':***' : ''}@`
    : ''
  return `${url.protocol}//${auth}${url.host}${url.pathname}`
}

/** Through any symlink, since a build directory is reached through several. */
function samePath(a: string, b: string): boolean {
  const real = (path: string) => {
    try {
      return realpathSync(path)
    } catch {
      return resolve(path)
    }
  }
  return real(a) === real(b)
}

/** Only this package's own build may push: the web app has a different database under the same `DATABASE_URL`. */
function ownBuild(cwd: string): boolean {
  return samePath(cwd, PACKAGE_DIR)
}

function pooled(url: URL): boolean {
  return (
    url.port === TRANSACTION_POOLER_PORT ||
    url.searchParams.get('pgbouncer') === 'true'
  )
}

export function planMigration(
  env: Env,
  cwd: string = PACKAGE_DIR,
): MigrationPlan {
  const named = DEPLOY_ENV_VARIABLES.some((name) => env[name]?.trim())
  // Every variable must agree: `DEPLOY_ENV=production` alone may be a preview sharing production's redis namespace.
  if (!isProductionDeploy((name) => env[name])) {
    return {
      action: 'skip',
      reason: named
        ? `not migrating: this deployment is ${resolveDeployEnv((name) => env[name])}, and the schema is pushed only where every one of ${DEPLOY_ENV_VARIABLES.join(', ')} that is set says production`
        : `not migrating: none of ${DEPLOY_ENV_VARIABLES.join(' or ')} is set, so this is not a production deploy`,
    }
  }

  if (!ownBuild(cwd)) {
    return {
      action: 'refuse',
      reason: `a production build running from ${cwd}, and this push belongs to the deploy rooted at apps/api. Every deployment here has a ${DATABASE_URL_VARIABLE} of its own, pointing at the store it serves, so a build that is not this service's is a build whose database this schema does not belong in. If this is the API's own build, its root directory is the setting to check (apps/api/DEPLOY.md §1)`,
    }
  }

  const override = env[MIGRATION_URL_VARIABLE]?.trim() ?? ''
  const variable = override ? MIGRATION_URL_VARIABLE : DATABASE_URL_VARIABLE
  const value = override || (env[DATABASE_URL_VARIABLE]?.trim() ?? '')

  if (value === '') {
    return {
      action: 'refuse',
      reason: `a production build with no ${DATABASE_URL_VARIABLE}: there is no database to apply supabase/migrations/ to, and the service could not serve one either. Set it on the deployment (apps/api/DEPLOY.md §2)`,
    }
  }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return {
      action: 'refuse',
      reason: `${variable} is not a URL. It must be a Postgres connection string — \`postgresql://postgres:<password>@<host>:5432/postgres\``,
    }
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol) || url.hostname === '') {
    return {
      action: 'refuse',
      reason: `${variable} is \`${url.protocol}\`, not a Postgres connection string. Supabase's Connect dialog is where that string is; the publishable, secret and JWKS values on the API settings page are for PostgREST and this service uses none of them`,
    }
  }

  // Not on the override: it is the escape hatch, taken as given.
  if (!override && pooled(url)) {
    return {
      action: 'refuse',
      reason: `${DATABASE_URL_VARIABLE} goes through the transaction pooler (port ${TRANSACTION_POOLER_PORT}, or pgbouncer=true), which hands each statement whatever connection is free — a migration's session state and its advisory lock do not survive that. Leave it as the runtime's connection and set ${MIGRATION_URL_VARIABLE} to the session pooler or the direct connection (port 5432) from the same Connect dialog`,
    }
  }

  const target = redactDatabaseUrl(value)
  return {
    action: 'push',
    reason: `applying supabase/migrations/ to ${target}`,
    target,
    argv: [
      'db',
      'push',
      // One argv entry, never a shell string, so a password's space or `$` survives.
      `--remote=${value}`,
      // Hosted changes prompt, and a prompt in a build is a hung build.
      '--yes',
      // The Vault secrets are created by hand per database (DEPLOY.md §0.1); a sync from config.toml would clear them.
      '--skip-vault',
      // The CLI does not search upward for config.toml.
      '--workdir',
      WORKDIR,
    ],
  }
}

function pushWithCli(argv: ReadonlyArray<string>): void {
  if (!existsSync(CLI)) {
    throw new Error(
      `the Supabase CLI is not installed at ${CLI} — the build's install step has to reach the workspace root's devDependencies`,
    )
  }
  execFileSync(CLI, [...argv], { stdio: 'inherit', timeout: PUSH_TIMEOUT_MS })
}

export interface MigrateOptions {
  readonly env?: Env
  readonly cwd?: string
  readonly run?: (argv: ReadonlyArray<string>) => void
  readonly log?: (message: string) => void
  readonly fail?: (message: string) => void
}

export function migrateOnDeploy(options: MigrateOptions = {}): number {
  const env = options.env ?? process.env
  const log = options.log ?? ((message: string) => console.info(message))
  const fail = options.fail ?? ((message: string) => console.error(message))

  const plan = planMigration(env, options.cwd ?? process.cwd())
  if (plan.action === 'skip') {
    log(plan.reason)
    return 0
  }
  if (plan.action === 'refuse') {
    fail(`refusing to build: ${plan.reason}`)
    return 1
  }

  log(plan.reason)
  try {
    ;(options.run ?? pushWithCli)(plan.argv)
  } catch {
    // Not the error: `execFileSync` puts the command line, password included, in its message. The CLI already said why.
    fail(
      `supabase db push failed against ${plan.target} — see the CLI output above`,
    )
    return 1
  }
  log(`supabase/migrations/ applied to ${plan.target}`)
  return 0
}

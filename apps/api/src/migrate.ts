import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEPLOY_ENV_VARIABLES,
  isProductionDeploy,
  resolveDeployEnv,
} from '@onandon/events-core/config'
import { PACKAGE_DIR, WORKDIR } from './paths.ts'

// `supabase db push`, run by this service's own production build and by
// nothing else. Nothing in the app migrates — a service reaching a database
// nobody pushed to answers /healthz with `the event store schema is not
// present` — so the push has to happen somewhere, and the build is the one
// place that runs before the deployment it belongs to goes live. Additive
// migrations then apply while the old deployment is still serving, which is
// the order that makes them safe.
//
// The push is `--remote=<url>`, which is why there is no Supabase access
// token, project ref or database password anywhere in this: the CLI takes a
// connection string as its target and documents `--password` as unused in
// that mode, so `DATABASE_URL` — which the project needs set regardless — is
// the whole credential. Verified against the pinned CLI, which reports
// `{"target":{"kind":"db-url",...}}` and connects, with no account
// credentials in its environment (`tests/supabase-remote-url.stack.test.ts`).
//
// Preview builds deliberately do not push: there is one Supabase project
// behind every environment, so a preview that migrated would apply an
// unreviewed branch's schema to the live store.

/**
 * The pinned CLI, not whichever one a PATH has — the same binary the lockfile
 * installs and `pnpm test:stack` checked these migrations against. It lives in
 * the workspace root's `node_modules`, so a build whose install step skipped
 * the root's devDependencies fails here by name rather than at the push.
 */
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
      /** The target with its password replaced — the only form fit to log. */
      readonly target: string
      readonly argv: ReadonlyArray<string>
    }

/**
 * A connection string with nothing secret left in it: scheme, role, host, port
 * and database, which is everything needed to tell the right database from the
 * wrong one. Parameters are dropped rather than sorted into secret and not —
 * `options=` carries whatever a deployment puts in it, and the two parameters
 * that matter here are reported by the check that reads them.
 */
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

/**
 * Whether this is the build of the project that asked for it. Both deployable
 * apps have a `DATABASE_URL` under that name and they are different
 * databases, so the one thing that must never happen is this push running
 * from the web app's build — it would apply the API's schema to the store that
 * app serves. A deploy builds in the directory it is rooted at, so the
 * directory is which build this is, and only this package's own is this
 * service's. Nowhere else, including the workspace root: a build rooted there
 * is some project with a `DATABASE_URL` of its own.
 */
function ownBuild(cwd: string): boolean {
  return samePath(cwd, PACKAGE_DIR)
}

function pooled(url: URL): boolean {
  return (
    url.port === TRANSACTION_POOLER_PORT ||
    url.searchParams.get('pgbouncer') === 'true'
  )
}

/**
 * What the build should do, from its environment alone. Separate from doing it
 * so that the decision — which is the part that fails invisibly — is the part
 * under test.
 */
export function planMigration(
  env: Env,
  /** Where the build is running. Defaulted so the decisions below read as the
   * project's own; `migrateOnDeploy` passes the real one. */
  cwd: string = PACKAGE_DIR,
): MigrationPlan {
  const named = DEPLOY_ENV_VARIABLES.some((name) => env[name]?.trim())
  // Every variable agreeing, not the first that answers: `DEPLOY_ENV` alone
  // says production on a preview told to share production's redis namespace,
  // and pushing from there is the one mistake with no way back.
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

  // Checked on DATABASE_URL and not on the override: whoever sets a variable
  // named for migrations has decided what migrations connect through, and a
  // refusal with no way around it is a project that cannot deploy at all.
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
      // One argv entry, never a shell string: a password holding a space or a
      // `$` would otherwise be split or expanded.
      `--remote=${value}`,
      // Hosted changes prompt, and a prompt in a build is a hung build.
      '--yes',
      // `db push` syncs Vault secrets from config.toml first, and config.toml
      // declares none — the ingest schedule's two are created by hand per
      // database (DEPLOY.md §0.1), so a sync is how they get cleared.
      '--skip-vault',
      // The CLI reads config.toml from the directory it is given with no
      // search upward, and the build's cwd is `apps/api`.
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
  // The CLI's own output goes straight to the build log. It names the host and
  // port it connected to and not the password it used.
  execFileSync(CLI, [...argv], { stdio: 'inherit', timeout: PUSH_TIMEOUT_MS })
}

export interface MigrateOptions {
  readonly env?: Env
  readonly cwd?: string
  readonly run?: (argv: ReadonlyArray<string>) => void
  readonly log?: (message: string) => void
  readonly fail?: (message: string) => void
}

/** The build's exit code: non-zero fails it, and no deployment goes live. */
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
    // Deliberately not the error: `execFileSync` puts the command line in the
    // message it throws, `--remote=` and password included, and a failed
    // build's log is the one someone pastes into an issue. The CLI has
    // already printed why it failed, above this line.
    fail(
      `supabase db push failed against ${plan.target} — see the CLI output above`,
    )
    return 1
  }
  log(`supabase/migrations/ applied to ${plan.target}`)
  return 0
}

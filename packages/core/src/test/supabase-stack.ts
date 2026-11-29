import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// A real Supabase Postgres for the handful of things no PGlite can answer:
// `pg_cron`, `pg_net` and `supabase_vault` ship with the server, not with the
// schema. The CLI's stack backend runs it as host processes — `--runtime
// native` — so checking the ingest schedule costs no container engine.
//
// The stack is named, not the project's own, and takes whatever ports the CLI
// hands it (`supabase/config.toml` sets none), so it cannot collide with
// another checkout's stack or with a dev database on a known port.

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

/** The pinned CLI, not whichever one a PATH has: 3.4.0 added the native runtime. */
const CLI = resolve(REPO_ROOT, 'node_modules/.bin/supabase')

/** Its own stack, so a suite never resets a database someone is developing against. */
const STACK = 'onandon-events-test'

// `--runtime` is not a default: `auto` is Docker first, and the choice sticks
// to the stack it created. `--eager` activates the database up front and turns
// off the idle stop that would otherwise park it mid-suite.
export const START_ARGS = ['start', '--runtime', 'native', '--eager']

export type SupabaseStack = {
  /** `native` when no container engine was used. */
  runtime: string
  databaseUrl: string
}

function cli(args: Array<string>): string {
  if (!existsSync(CLI)) {
    throw new Error(
      `the Supabase CLI is not installed at ${CLI} — run \`pnpm install\``,
    )
  }
  // `--stack` by flag, not by SUPABASE_STACK: an exported one would send a
  // start, a reset or a stop at whatever stack a shell was last pointed at.
  return execFileSync(
    CLI,
    [
      ...args,
      '--stack',
      STACK,
      '--output-format',
      'json',
      '--workdir',
      REPO_ROOT,
    ],
    {
      encoding: 'utf8',
      // A cold start downloads the server binaries before it can boot them.
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
    },
  )
}

/**
 * The CLI prints its progress as text and its result as one JSON object on the
 * last line, so take the last line that parses.
 */
function result(output: string): Record<string, unknown> {
  for (const line of output.trimEnd().split('\n').reverse()) {
    if (!line.startsWith('{')) continue
    // Caught, or this is not "the last line that parses": one progress line
    // opening with a brace would abort the scan instead of being skipped, and
    // the throw below — which prints the output — is the better failure.
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (parsed !== null && typeof parsed === 'object') {
      return parsed as Record<string, unknown>
    }
  }
  throw new Error(`no JSON result in CLI output:\n${output}`)
}

/**
 * Brings the stack up, or adopts the running one, and resets the database so
 * the schema is what `supabase/migrations/` builds and nothing a previous run
 * left behind — a stop preserves its data.
 */
export function startSupabaseStack(): SupabaseStack {
  const started = result(cli(START_ARGS))

  const runtime = started.runtime
  const env = started.env
  const databaseUrl =
    env !== null && typeof env === 'object'
      ? (env as Record<string, unknown>).DB_URL
      : undefined

  if (typeof runtime !== 'string' || typeof databaseUrl !== 'string') {
    throw new Error(`unexpected start result: ${JSON.stringify(started)}`)
  }

  cli(['db', 'reset'])

  return { runtime, databaseUrl }
}

export function stopSupabaseStack(): void {
  cli(['stop'])
}

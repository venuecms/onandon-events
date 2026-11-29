import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// A real Supabase for what PGlite lacks (pg_cron, pg_net, Vault), on the CLI's
// native runtime. A named stack, so it never collides with a dev database.

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

/** The pinned CLI: 3.4.0 added the native runtime. */
const CLI = resolve(REPO_ROOT, 'node_modules/.bin/supabase')

const STACK = 'onandon-events-test'

// `auto` would pick Docker first; `--eager` disables the idle stop mid-suite.
export const START_ARGS = ['start', '--runtime', 'native', '--eager']

export type SupabaseStack = {
  runtime: string
  databaseUrl: string
}

function cli(args: Array<string>): string {
  if (!existsSync(CLI)) {
    throw new Error(
      `the Supabase CLI is not installed at ${CLI} — run \`pnpm install\``,
    )
  }
  // By flag, not SUPABASE_STACK: an exported one could aim a reset elsewhere.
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
      // A cold start downloads the server binaries first.
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
    },
  )
}

function result(output: string): Record<string, unknown> {
  for (const line of output.trimEnd().split('\n').reverse()) {
    if (!line.startsWith('{')) continue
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

/** Resets the database too: a stop preserves the previous run's data. */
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

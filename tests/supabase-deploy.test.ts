import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import picomatch from 'picomatch'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { REPO_ROOT } from './workspace-layout'
import { migrationFiles } from '../packages/core/src/test/migrations'

// Nothing in the app migrates any more, so a merge is the only thing that
// changes the schema. Every assertion here is a way that can fail while
// looking like it worked: a path filter that does not match the new file, a
// `db push` that pushed to nowhere, a dry run that printed instead of
// applying. The service then starts against a database missing the column, and
// the green check on the PR is the last place anyone would look.

const WORKFLOW = '.github/workflows/supabase-migrations.yml'

type Workflow = {
  on?: {
    push?: { branches?: Array<string>; paths?: Array<string> }
    workflow_dispatch?: unknown
  }
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean }
  jobs?: Record<
    string,
    {
      environment?: string
      steps?: Array<{
        uses?: string
        run?: string
        env?: Record<string, string>
      }>
    }
  >
}

function workflow(): Workflow {
  return parse(readFileSync(resolve(REPO_ROOT, WORKFLOW), 'utf8')) as Workflow
}

/** Every `run:` line in the workflow, joined — the push is one of them. */
function runScripts(): string {
  return Object.values(workflow().jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? '')
    .join('\n')
}

/** The one command that applies the schema. */
function pushCommand(): string {
  const lines = runScripts()
    .split('\n')
    .filter((line) => /\bdb\s+push\b/.test(line))

  expect(lines).toHaveLength(1)
  return lines[0]
}

describe('the workflow that pushes the schema', () => {
  it('runs on the branches a PR is merged into', () => {
    expect(workflow().on?.push?.branches).toEqual(['dev', 'main'])
  })

  // The filter is the whole trigger: a migration whose path it does not match
  // merges, deploys and is never applied, and `supabase db push` is not run to
  // say so.
  it('matches every migration in the directory it pushes', () => {
    const paths = workflow().on?.push?.paths ?? []
    const matches = picomatch(paths)

    expect(
      migrationFiles().filter(
        (file) => !matches(`supabase/migrations/${file}`),
      ),
    ).toEqual([])
  })

  // `config.toml` decides which Postgres version the shadow build uses and
  // which services a stack starts; the CLI reads it on every push.
  it('matches the project config too', () => {
    expect(
      picomatch(workflow().on?.push?.paths ?? [])('supabase/config.toml'),
    ).toBe(true)
  })

  // A branch whose secrets are missing should fail, not fall through to
  // another branch's project. An interpolated name cannot resolve to one
  // shared environment the way a literal can.
  it('takes its project from an environment named after the branch', () => {
    const environments = Object.values(workflow().jobs ?? {}).map(
      (job) => job.environment,
    )

    expect(environments).toHaveLength(1)
    expect(environments[0]).toContain('github.ref_name')
  })

  // Two merges in a minute would otherwise run two pushes at once against one
  // database. Cancelling the loser is worse than queueing it: the CLI records
  // a version as applied after the file succeeds, so a push killed between two
  // files leaves the history table saying less than the database holds.
  it('queues a second push rather than cancelling the first', () => {
    expect(workflow().concurrency?.group).toBeTruthy()
    expect(workflow().concurrency?.['cancel-in-progress']).toBe(false)
  })

  it('pushes with the CLI the lockfile pins, not one CI installs', () => {
    expect(pushCommand()).toMatch(/\bpnpm\b.*\bsupabase\b/)
    expect(
      Object.values(workflow().jobs ?? {})
        .flatMap((job) => job.steps ?? [])
        .map((step) => step.uses ?? ''),
    ).not.toContain('supabase/setup-cli')
  })

  // `db push` targets the local stack by default in this CLI, and there is no
  // local stack on a runner: without `--remote` the step fails, or worse
  // succeeds against something that is not the project.
  it('names a remote to push to', () => {
    expect(pushCommand()).toMatch(/--remote[= ]/)
  })

  // Hosted changes prompt, and a prompt on a runner is a hung job.
  it('answers the prompt it would otherwise wait on', () => {
    expect(pushCommand()).toContain('--yes')
  })

  // The schedule's API origin and cron secret are Vault secrets created by
  // hand per database (apps/api/DEPLOY.md §0.1). `db push` syncs Vault from
  // config.toml unless told not to, and config.toml declares none — so without
  // this flag a push is one upstream default away from clearing the two
  // secrets the ingest reads.
  it('leaves the vault alone', () => {
    expect(pushCommand()).toContain('--skip-vault')
  })

  // The failure this file exists for: a workflow that prints what it would do,
  // goes green, and applies nothing.
  it('applies the migrations rather than printing them', () => {
    expect(pushCommand()).not.toContain('--dry-run')
  })
})

describe('what the workflow needs set up', () => {
  // The secrets are the one part nobody can read off the repo. A workflow
  // reading a secret the deploy doc never mentions is a push that fails the
  // first time it matters, for a reason only the run log holds.
  it('reads only secrets the deploy doc tells scazan to create', () => {
    const doc = readFileSync(resolve(REPO_ROOT, 'apps/api/DEPLOY.md'), 'utf8')
    const source = readFileSync(resolve(REPO_ROOT, WORKFLOW), 'utf8')
    const read = [
      ...new Set(
        [...source.matchAll(/secrets\.([A-Z_]+)/g)].map((match) => match[1]),
      ),
    ]

    expect(read.length).toBeGreaterThan(0)
    expect(read.filter((secret) => !doc.includes(secret))).toEqual([])
  })
})

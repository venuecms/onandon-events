import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './workspace-layout'
import {
  DATABASE_URL_VARIABLE,
  MIGRATION_URL_VARIABLE,
} from '../apps/api/src/migrate.ts'

// Nothing in the app migrates, so something outside it has to, and that
// something is the API's own Vercel production build
// (`apps/api/src/migrate.ts`, decisions tested beside it). What this file
// guards is the wiring, every piece of which can come apart while a
// deployment still goes Ready: a build command pointing at a file that no
// longer pushes, a push moved back into a shell line where the
// production-only gate does not apply, a variable the build reads that the
// deploy doc never tells anyone to set. The service then starts against a
// database missing the column, and a green deployment is the last place
// anyone would look.

const CONFIG = 'apps/api/vercel.json'
const ENTRY = 'apps/api/src/entry.migrate.ts'
const DOC = 'apps/api/DEPLOY.md'

type VercelConfig = {
  buildCommand?: string
  outputDirectory?: string
}

const read = (relativePath: string) =>
  readFileSync(resolve(REPO_ROOT, relativePath), 'utf8')

function config(): VercelConfig {
  return JSON.parse(read(CONFIG)) as VercelConfig
}

/** Tracked files under a directory, or none if git knows of none. */
function tracked(pathspec: string): Array<string> {
  return execFileSync('git', ['ls-files', '--', pathspec], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean)
}

describe('the build that applies the schema', () => {
  it('runs on a build command of its own, from the file under test', () => {
    const buildCommand = config().buildCommand ?? ''

    // The cwd of a build is the project's root directory, `apps/api`.
    expect(buildCommand).toContain('src/entry.migrate.ts')
    expect(existsSync(resolve(REPO_ROOT, ENTRY))).toBe(true)
    expect(read(ENTRY)).toContain('migrateOnDeploy')
  })

  // The whole gate — production only, a refusal when there is no database,
  // and no password in the log — lives in the module that entry calls. A
  // shell line doing the push directly looks equivalent and has none of it:
  // it would migrate from every preview build too.
  it('does not push from the build command itself', () => {
    expect(config().buildCommand).not.toMatch(/\bdb\s+push\b/)
  })

  it('runs the entry under plain node, which is what the service already does', () => {
    expect(config().buildCommand).toMatch(/^node\s/)
  })
})

// Naming a build command means naming an output directory, and whatever is in
// it is served ahead of the `rewrites` entry that hands everything else to the
// Hono app. The default is the project root — `src/`, `package.json`,
// `DEPLOY.md` — so the directory exists, is declared, and holds nothing.
describe('what the build publishes', () => {
  it('declares an output directory that exists', () => {
    const output = config().outputDirectory
    expect(output).toBe('public')
    expect(existsSync(resolve(REPO_ROOT, 'apps/api', output ?? ''))).toBe(true)
  })

  it('publishes nothing from it', () => {
    expect(
      readdirSync(resolve(REPO_ROOT, 'apps/api/public')).filter(
        (entry) => entry !== '.gitkeep',
      ),
    ).toEqual([])
  })
})

describe('where the push no longer happens', () => {
  // It was a GitHub Actions workflow, which put the schema on a different
  // trigger from the deployment that needs it — a merge, racing the build.
  // Nothing in this repo runs on GitHub, and a workflow pushing to Supabase
  // would now be a second thing applying migrations on its own schedule.
  it('is not a GitHub workflow', () => {
    const workflows = tracked('.github/**')

    expect(
      workflows.filter((file) => /\bdb\s+push\b/.test(read(file))),
    ).toEqual([])
  })

  // The positive control for the assertion above: it passes when the push is
  // wired up correctly and when it is wired up nowhere at all.
  it('is wired up somewhere, so the absence above means something', () => {
    expect(read(ENTRY)).toContain('migrateOnDeploy')
    expect(config().buildCommand).toBeTruthy()
  })

  // Prose is how the next person finds the mechanism. A document still
  // describing the workflow would send them to a file that is not there.
  it('is not described as one anywhere', () => {
    const docs = tracked('*.md')
    expect(docs.length).toBeGreaterThan(3)

    expect(
      docs.filter((file) => read(file).includes('supabase-migrations.yml')),
    ).toEqual([])
  })
})

describe('what the build needs set up', () => {
  /**
   * Every environment variable the migration step reads: the one it branches
   * on, plus the two connection strings it names as constants. The deploy doc
   * is the only place their values can come from, so each has to be in it.
   */
  function variablesRead(): Array<string> {
    const source = read('apps/api/src/migrate.ts')
    const branched = [...source.matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)].map(
      (match) => match[1],
    )
    return [
      ...new Set([...branched, DATABASE_URL_VARIABLE, MIGRATION_URL_VARIABLE]),
    ]
  }

  it('reads the three variables it is documented to read', () => {
    expect(variablesRead().sort()).toEqual([
      'DATABASE_URL',
      'MIGRATION_DATABASE_URL',
      'VERCEL_ENV',
    ])
  })

  it('reads only variables the deploy doc tells scazan about', () => {
    const doc = read(DOC)

    expect(variablesRead().filter((name) => !doc.includes(name))).toEqual([])
  })

  // The CLI is the lockfile's, not whichever one a PATH holds, so the build's
  // install step has to reach the workspace root's devDependencies. A build
  // installing only `apps/api` fails at the push with the CLI missing.
  it('pushes with the CLI the lockfile pins', () => {
    expect(
      JSON.parse(read('package.json')).devDependencies?.supabase,
    ).toBeTruthy()
    expect(read('apps/api/src/migrate.ts')).toContain(
      'node_modules/.bin/supabase',
    )
  })
})

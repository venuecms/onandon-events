import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, readManifest, workspacePackages } from './workspace-layout'
import {
  DATABASE_URL_VARIABLE,
  MIGRATION_URL_VARIABLE,
} from '../apps/api/src/migrate.ts'
import { DEPLOY_ENV_VARIABLES } from '../packages/core/src/config.ts'

// Nothing in the app migrates, so something outside it has to, and that
// something is the API's own production build (`apps/api/src/migrate.ts`,
// decisions tested beside it). What this file guards is the wiring, every
// piece of which can come apart while a deployment still goes Ready: a build
// command pointing at a file that no longer pushes, a push moved back into a
// shell line where the production-only gate does not apply, a variable the
// build reads that the deploy doc never tells anyone to set. The service then starts against a
// database missing the column, and a green deployment is the last place
// anyone would look.

const CONFIG = 'apps/api/vercel.json'
const ENTRY = 'apps/api/src/deploy/vercel/entry.build.ts'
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
    expect(buildCommand).toContain('src/deploy/vercel/entry.build.ts')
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

// apps/web and apps/api are two deploys over one repo, and each has a
// `DATABASE_URL` — the same variable name, two different databases. So the
// push must be reachable from one build and from no other: a web
// build that ran it would apply the API's schema to the store the web app is
// serving, and the first `create table` it collided with would fail that
// deploy. The runtime half of this is in `apps/api/src/migrate.ts`, which
// refuses a production build that is not running from `apps/api`; what is
// asserted here is that nothing offers it the chance.
describe('the builds that cannot reach the push', () => {
  const LIFECYCLE = new Set([
    'preinstall',
    'install',
    'postinstall',
    'prepare',
    'prepack',
    'prepublish',
    'prepublishOnly',
    'prebuild',
    'build',
    'postbuild',
    'vercel-build',
  ])

  // `pnpm -r run build` and `pnpm install` are the two things that run a
  // script in a package nobody asked about. apps/api declares neither — its
  // own bundle is `pnpm bundle`, which applies no schema — which is why the
  // API deploy needs a `buildCommand` at all.
  it('leaves apps/api nothing a recursive build or an install would run', () => {
    expect(
      Object.keys(readManifest('apps/api').scripts ?? {}).filter((name) =>
        LIFECYCLE.has(name),
      ),
    ).toEqual([])
  })

  it('builds one app from the root, and it is the web app', () => {
    expect(
      workspacePackages()
        .filter((pkg) => pkg.manifest.scripts?.build)
        .map((pkg) => pkg.dir),
    ).toEqual(['apps/web'])
  })

  // The web build is one tool over its own directory. Anything fanning out
  // from here — `pnpm -r`, a `--filter`, a path into another app — is a web
  // deploy running part of the API's, and a production deploy is a production
  // deploy for both.
  it('keeps the web build inside the web app', () => {
    expect(readManifest('apps/web').scripts?.build).toBe('vite build')
  })

  it('runs no step the deploy configs do not show', () => {
    const scripts = [
      readManifest('.'),
      ...workspacePackages().map((p) => p.manifest),
    ].flatMap((manifest) => Object.values(manifest.scripts ?? {}))

    expect(scripts.filter((script) => script.includes('migrate'))).toEqual([])
  })

  // A build command on the web deploy is the one place a push could be
  // spelled out by hand, and the dashboard field overrides this file — so the
  // doc says to leave that empty (DEPLOY.md §1) and this says the repo asks
  // for nothing there.
  it('gives the web project no build or install command of its own', () => {
    const web = JSON.parse(read('apps/web/vercel.json')) as Record<
      string,
      unknown
    >

    expect('buildCommand' in web).toBe(false)
    expect('installCommand' in web).toBe(false)
  })

  // The build command is a path resolved against the project's root
  // directory. No other root directory in this repo has it, so the command
  // cannot be run by a project it was not written for even if the field were
  // copied across verbatim.
  it('names the entry by a path only a project rooted at apps/api resolves', () => {
    const roots = ['.', 'apps/web', ...workspacePackages().map((p) => p.dir)]
      .filter((dir) => dir !== 'apps/api')
      .map((dir) => resolve(REPO_ROOT, dir, 'src/deploy/vercel/entry.build.ts'))

    expect(roots.filter(existsSync)).toEqual([])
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
   * Every environment variable the migration step reads: the ones that decide
   * whether this is a production deploy, plus the two connection strings it
   * names as constants. The deploy doc is the only place their values can come
   * from, so each has to be in it.
   */
  function variablesRead(): Array<string> {
    const source = read('apps/api/src/migrate.ts')
    // `env[NAME]` and `env.NAME` both, since the step reads some by name from
    // a list and the rest as properties. Scraped rather than listed, so a
    // variable added to that file cannot stay out of the doc by staying out of
    // this test.
    // A bracket read names the module's own constant, so the two it exports
    // are resolved back to the variable they hold. One it does not export
    // scrapes as the constant's name and fails the doc check below under that
    // name — loud and roughly right, which is the failure to prefer.
    const named: Record<string, string | undefined> = {
      DATABASE_URL_VARIABLE,
      MIGRATION_URL_VARIABLE,
    }
    const scraped = [
      ...source.matchAll(/\benv(?:\.|\[)([A-Z][A-Z0-9_]*)/g),
    ].map((match) => named[match[1]] ?? match[1])
    return [
      ...new Set([
        ...scraped,
        ...DEPLOY_ENV_VARIABLES,
        DATABASE_URL_VARIABLE,
        MIGRATION_URL_VARIABLE,
      ]),
    ]
  }

  it('reads the four variables it is documented to read', () => {
    expect(variablesRead().sort()).toEqual([
      'DATABASE_URL',
      'DEPLOY_ENV',
      'MIGRATION_DATABASE_URL',
      'VERCEL_ENV',
    ])
  })

  // The gate is core's, not a second copy of the precedence: a build step
  // deciding "production" differently from the process it deploys is how a
  // schema gets pushed to a database the service is not pointed at.
  it('decides which deployment it is the way the service does', () => {
    expect(read('apps/api/src/migrate.ts')).toContain('resolveDeployEnv')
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

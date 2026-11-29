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

    expect(buildCommand).toContain('src/deploy/vercel/entry.build.ts')
    expect(existsSync(resolve(REPO_ROOT, ENTRY))).toBe(true)
    expect(read(ENTRY)).toContain('migrateOnDeploy')
  })

  it('does not push from the build command itself', () => {
    expect(config().buildCommand).not.toMatch(/\bdb\s+push\b/)
  })

  it('runs the entry under plain node, which is what the service already does', () => {
    expect(config().buildCommand).toMatch(/^node\s/)
  })
})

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

  it('gives the web project no build or install command of its own', () => {
    const web = JSON.parse(read('apps/web/vercel.json')) as Record<
      string,
      unknown
    >

    expect('buildCommand' in web).toBe(false)
    expect('installCommand' in web).toBe(false)
  })

  it('names the entry by a path only a project rooted at apps/api resolves', () => {
    const roots = ['.', 'apps/web', ...workspacePackages().map((p) => p.dir)]
      .filter((dir) => dir !== 'apps/api')
      .map((dir) => resolve(REPO_ROOT, dir, 'src/deploy/vercel/entry.build.ts'))

    expect(roots.filter(existsSync)).toEqual([])
  })
})

describe('where the push no longer happens', () => {
  it('is not a GitHub workflow', () => {
    const workflows = tracked('.github/**')

    expect(
      workflows.filter((file) => /\bdb\s+push\b/.test(read(file))),
    ).toEqual([])
  })

  it('is wired up somewhere, so the absence above means something', () => {
    expect(read(ENTRY)).toContain('migrateOnDeploy')
    expect(config().buildCommand).toBeTruthy()
  })

  it('is not described as one anywhere', () => {
    const docs = tracked('*.md')
    expect(docs.length).toBeGreaterThan(3)

    expect(
      docs.filter((file) => read(file).includes('supabase-migrations.yml')),
    ).toEqual([])
  })
})

describe('what the build needs set up', () => {
  function variablesRead(): Array<string> {
    const source = read('apps/api/src/migrate.ts')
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

  it('decides which deployment it is the way the service does', () => {
    expect(read('apps/api/src/migrate.ts')).toContain('resolveDeployEnv')
  })

  it('reads only variables the deploy doc tells scazan about', () => {
    const doc = read(DOC)

    expect(variablesRead().filter((name) => !doc.includes(name))).toEqual([])
  })

  it('pushes with the CLI the lockfile pins', () => {
    expect(
      JSON.parse(read('package.json')).devDependencies?.supabase,
    ).toBeTruthy()
    expect(read('apps/api/src/migrate.ts')).toContain(
      'node_modules/.bin/supabase',
    )
  })
})

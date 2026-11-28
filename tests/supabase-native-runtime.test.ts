import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import picomatch from 'picomatch'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, readManifest } from './workspace-layout'
import { START_ARGS } from '../packages/core/src/test/supabase-stack'
import coreConfig from '../packages/core/vitest.config'
import rootConfig from '../vitest.config'
import stackConfig from '../vitest.stack.config'

// The local Supabase runs as host processes, not containers. Three pieces have
// to agree on that and each fails quietly on its own:
//
//   - without `[experimental] stack = true`, `--runtime native` is not a flag
//     the CLI has, and a start fails on the argument rather than the setup;
//   - without `--runtime native`, the default is `auto`, which the CLI
//     documents as Docker first — so a machine with a reachable engine starts
//     containers, and the choice is then persisted for that stack;
//   - a CLI older than 3.4.0 has no native runtime at all, and whichever one a
//     PATH holds may be anything, so the repo pins its own.

/** The version `--runtime native` and the stack backend were verified on. */
const MIN_CLI_VERSION = '3.4.0'

const CONFIG = 'supabase/config.toml'
const LOCK = 'supabase/supabase.lock'
const STACK_CONFIG = 'vitest.stack.config.ts'

const read = (relativePath: string) =>
  readFileSync(resolve(REPO_ROOT, relativePath), 'utf8')

/** Body of a top-level TOML table, up to the next table header. */
function tomlTable(toml: string, name: string): string | null {
  const match = new RegExp(
    `^\\[${name}\\]$([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`,
    'm',
  ).exec(toml)
  return match?.[1] ?? null
}

/** Every `supabase start ...` invocation a file carries, flags included. */
const startCommands = (text: string): Array<string> =>
  text.match(/supabase start[^\n"'`]*/g) ?? []

/** Tracked prose, so a new document is covered without being listed here. */
const docs = (): Array<string> =>
  execFileSync('git', ['ls-files', '*.md'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')

const versionParts = (version: string): Array<number> =>
  version.replace(/^\D*/, '').split('.').map(Number)

describe('the local supabase runtime', () => {
  it('opts the project into the stack backend, which `--runtime` lives behind', () => {
    expect(tomlTable(read(CONFIG), 'experimental')).toMatch(/^stack = true$/m)
  })

  it('pins a CLI that has a native runtime', () => {
    const pinned = readManifest('.').devDependencies?.supabase
    expect(pinned).toBeDefined()

    const parts = versionParts(pinned ?? '')
    const minimum = versionParts(MIN_CLI_VERSION)
    expect(parts.length).toBe(minimum.length)

    // Lexicographic, so the *first* component that differs decides. A
    // `some(part > minimum[i])` would pass 3.3.9 on its patch number alone,
    // and 2.99.0 on its minor — both older than the release the native
    // runtime arrived in.
    const firstDifference = parts.findIndex(
      (part, index) => part !== minimum[index],
    )
    expect(
      firstDifference === -1 ||
        parts[firstDifference] > minimum[firstDifference],
    ).toBe(true)
  })

  // `pnpm test` is hermetic and needs nothing installed; the suites that start
  // a Supabase are a separate config, reached by a separate script. Were they
  // collected by the default run, every contributor and CI would start one.
  it('reaches the suites that start one by a script of their own', () => {
    const scripts = readManifest('.').scripts ?? {}
    expect(scripts['test:stack']).toContain(STACK_CONFIG)
    expect(scripts.test).not.toContain(STACK_CONFIG)
  })

  it('leaves them out of the default run and in the stack run', () => {
    const file = 'src/db/schedule.stack.test.ts'

    const core = coreConfig.test ?? {}
    expect(picomatch.isMatch(file, core.include ?? [])).toBe(true)
    expect(picomatch.isMatch(file, core.exclude ?? [])).toBe(true)

    expect(
      picomatch.isMatch(
        `packages/core/${file}`,
        stackConfig.test?.include ?? [],
      ),
    ).toBe(true)
  })

  // The same split for the workspace guards, whose project collects
  // `tests/**/*.test.ts` — a name a `.stack.test.ts` matches.
  it('keeps a workspace stack suite out of the default run too', () => {
    const file = 'tests/supabase-remote-url.stack.test.ts'

    const workspace = (rootConfig.test?.projects ?? []).flatMap((project) =>
      typeof project === 'object' &&
      project !== null &&
      'test' in project &&
      project.test?.name === 'workspace'
        ? [project.test]
        : [],
    )
    expect(workspace).toHaveLength(1)

    expect(picomatch.isMatch(file, workspace[0].include ?? [])).toBe(true)
    expect(picomatch.isMatch(file, workspace[0].exclude ?? [])).toBe(true)
    expect(picomatch.isMatch(file, stackConfig.test?.include ?? [])).toBe(true)
  })

  it('starts the suite stack natively', () => {
    const runtime = START_ARGS.indexOf('--runtime')
    expect(runtime).toBeGreaterThanOrEqual(0)
    expect(START_ARGS[runtime + 1]).toBe('native')
  })

  it('documents no start that leaves the runtime to the CLI', () => {
    const documented = docs().flatMap((doc) => startCommands(read(doc)))
    expect(documented.length).toBeGreaterThan(0)
    documented.forEach((command) =>
      expect(command).toContain('--runtime native'),
    )
  })

  // A `pnpm supabase start` is what writes this file, so an uncommitted one
  // leaves the tree dirty after a test run, and a stale one fails the start
  // under `--frozen`, which the CLI implies in CI.
  it('pins the server the start resolves, at the version config.toml declares', () => {
    const major = /^major_version = (\d+)$/m.exec(read(CONFIG))?.[1]
    expect(major).toBeDefined()

    const lock: unknown = JSON.parse(read(LOCK))
    const database =
      lock !== null && typeof lock === 'object' && 'services' in lock
        ? (
            lock.services as Record<
              string,
              { resolved?: { upstreamVersion?: string } }
            >
          ).database
        : undefined

    expect(database?.resolved?.upstreamVersion).toMatch(
      new RegExp(`^${major}\\.`),
    )
  })

  it('asks nobody to run a container', () => {
    let hits = ''
    try {
      hits = execFileSync(
        'git',
        [
          'grep',
          '-niE',
          '-e',
          'docker (run|compose)',
          '--',
          '*.md',
          '*.ts',
          '*.sql',
        ],
        { cwd: REPO_ROOT, encoding: 'utf8' },
      ).trim()
    } catch (err) {
      if ((err as { status?: number }).status !== 1) throw err
    }

    expect(hits).toBe('')
  })
})

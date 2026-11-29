import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CRON_FUNCTION,
  REPLAY_MAX_DURATION_SECONDS,
} from '../apps/api/src/deploy/vercel/build.ts'
import {
  REPO_ROOT,
  discoverCargoManifests,
  discoverPackageDirs,
  readManifest,
  workspaceConfig,
  workspaceIncludes,
  workspacePackages,
} from './workspace-layout'

// zod sits beside the toolchain rather than in @onandon/events-contracts alone: the
// schemas it exports are handed to @hono/zod-openapi in apps/api, and two
// resolved copies of zod make an `instanceof` check there fail.
const CATALOGUED = ['typescript', 'vitest', '@types/node', 'zod']

describe('workspace globs', () => {
  it('take every package in the repo into the workspace', () => {
    const globs = workspaceConfig().packages ?? []
    const leftOut = discoverPackageDirs().filter(
      (dir) => !workspaceIncludes(globs, dir),
    )

    expect(leftOut).toEqual([])
  })

  it('cover apps and packages', () => {
    expect(workspaceConfig().packages).toEqual(['apps/*', 'packages/*'])
  })

  it('find the five packages the API extraction is built from', () => {
    expect(workspacePackages().map((pkg) => pkg.manifest.name)).toEqual([
      '@onandon/events-api',
      '@onandon/events-web',
      '@onandon/events-api-client',
      '@onandon/events-contracts',
      '@onandon/events-core',
    ])
  })
})

for (const { dir, manifest } of workspacePackages()) {
  describe(dir, () => {
    it('extends the shared tsconfig', () => {
      const tsconfig = readFileSync(
        resolve(REPO_ROOT, dir, 'tsconfig.json'),
        'utf8',
      )

      expect(tsconfig).toContain('tsconfig.base.json')
    })

    // `pnpm -r run typecheck` and the root vitest projects glob are both
    // silent about a package that declares neither.
    it('typechecks and tests itself', () => {
      expect(manifest.scripts?.typecheck).toBe('tsc --noEmit')
      expect(manifest.scripts?.test).toBe('vitest run')
      expect(existsSync(resolve(REPO_ROOT, dir, 'vitest.config.ts'))).toBe(true)
    })

    it('takes its toolchain from the catalog', () => {
      const declared = { ...manifest.dependencies, ...manifest.devDependencies }
      const pinnedLocally = CATALOGUED.filter(
        (name) => name in declared && declared[name] !== 'catalog:',
      )

      expect(pinnedLocally).toEqual([])
    })
  })
}

describe('the workspace root', () => {
  const root = readManifest('.')

  // A hex digest, not the registry's base64 `dist.integrity`: corepack
  // rejects the base64 form as an invalid specification outright.
  it('pins pnpm 10, the version the repo is installed with', () => {
    expect(root.packageManager).toMatch(
      /^pnpm@10\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/,
    )
  })

  it('keeps the build allowlist the install depends on', () => {
    expect(workspaceConfig().allowBuilds).toEqual({
      esbuild: true,
      lightningcss: true,
    })
  })

  it('versions the shared toolchain in one place', () => {
    const catalog = workspaceConfig().catalog ?? {}

    expect(Object.keys(catalog).sort()).toEqual([...CATALOGUED].sort())
  })

  it('fans every gate out across the workspace', () => {
    expect(root.scripts).toMatchObject({
      dev: expect.stringContaining('pnpm -r'),
      build: expect.stringContaining('pnpm -r'),
      typecheck: expect.stringContaining('pnpm -r'),
      test: 'vitest run',
      lint: 'eslint',
      check: 'prettier --check .',
    })
  })

  // Every gate above fans out with `pnpm -r`, which reaches pnpm packages and
  // nothing else. A second toolchain in the repo is code no gate ever runs.
  it('holds no toolchain the gates cannot reach', () => {
    expect(discoverCargoManifests()).toEqual([])
  })

  it('runs one vitest over every package', () => {
    const config = readFileSync(resolve(REPO_ROOT, 'vitest.config.ts'), 'utf8')

    expect(config).toContain("'apps/*'")
    expect(config).toContain("'packages/*'")
  })
})

describe('@onandon/events-contracts', () => {
  const SRC = resolve(REPO_ROOT, 'packages/contracts/src')

  // Every relative import out of a module except the type-only ones, which
  // erase — `./coerce` takes its EventFilters from the schema module that
  // defines it and still pulls nothing at runtime.
  const VALUE_IMPORTS =
    /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?from\s+)?'([^']+)'/g

  // Walks that graph, so the assertion below is about everything an entry
  // reaches rather than its own first line.
  function graphOf(entry: string): Array<string> {
    const seen = new Set<string>()
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const [, typeOnly, specifier] of readFileSync(
        resolve(SRC, file),
        'utf8',
      ).matchAll(VALUE_IMPORTS)) {
        if (typeOnly || !specifier.startsWith('.')) continue
        const name = specifier.replace(/^\.\//, '')
        // Packages under packages/* carry the explicit `.ts` so plain Node can
        // load them through the exports map; tolerate either spelling.
        walk(name.endsWith('.ts') ? name : `${name}.ts`)
      }
    }
    walk(entry)
    return [...seen]
  }

  function importsZod(file: string): boolean {
    const source = readFileSync(resolve(SRC, file), 'utf8')
    return [...source.matchAll(VALUE_IMPORTS)].some(
      ([, typeOnly, specifier]) => !typeOnly && specifier === 'zod',
    )
  }

  it('exposes the zod-free half under its own subpath', () => {
    expect(readManifest('packages/contracts').exports).toEqual({
      '.': './src/index.ts',
      './primitives': './src/primitives-entry.ts',
    })
  })

  // apps/web's per-domain `types.ts` files and every route's validateSearch
  // import this entry. A schema reaching it would put zod — and a parse per
  // navigation — in front of the whole UI, and the import that did it would
  // look entirely ordinary.
  it('keeps zod out of that subpath, transitively', () => {
    expect(graphOf('primitives-entry.ts').filter(importsZod)).toEqual([])
  })

  it('still reaches zod from the root entry, or nothing validates', () => {
    expect(graphOf('index.ts').filter(importsZod).length).toBeGreaterThan(0)
  })
})

describe('apps/web', () => {
  it('keeps the #/* subpath import map, which is per package', () => {
    expect(readManifest('apps/web').imports).toEqual({ '#/*': './src/*' })
  })

  // Vite, the route generator, nitro and Vercel all read these relative to
  // the app, so one left behind at the root is read by nothing.
  it('owns every config its build reads, with none left at the root', () => {
    const owned = [
      'vite.config.ts',
      'tsr.config.json',
      'nitro.config.ts',
      'vercel.json',
      'components.json',
      '.env.example',
      'public',
      'scripts',
      'src',
    ]

    expect(
      owned.filter(
        (entry) => !existsSync(resolve(REPO_ROOT, 'apps/web', entry)),
      ),
    ).toEqual([])
    expect(
      owned.filter((entry) => existsSync(resolve(REPO_ROOT, entry))),
    ).toEqual([])
  })

  it('generates its route tree into its own src', () => {
    expect(
      existsSync(resolve(REPO_ROOT, 'apps/web/src/routeTree.gen.ts')),
    ).toBe(true)
  })
})

// Two files, one local setup: a developer copies both and runs the apps side
// by side. The browser reaches the web app at its `APP_URL` and sends that as
// its `Origin`, which the API compares against `WEB_ORIGINS` for CORS and
// again for CSRF — so examples that name different hosts for the same machine
// refuse every read, from the setup the files themselves prescribed.
describe('the local environment the examples describe', () => {
  function example(app: string): Record<string, string> {
    const entries = readFileSync(
      resolve(REPO_ROOT, app, '.env.example'),
      'utf8',
    )
      .split('\n')
      .filter((line) => /^\s*[A-Z]/.test(line))
      .map((line) => line.split('=') as [string, string])

    return Object.fromEntries(
      entries.map(([name, ...value]) => [name, value.join('=')]),
    )
  }

  it('lets the web app call the API from the origin it is served on', () => {
    expect(example('apps/api').WEB_ORIGINS.split(',')).toContain(
      example('apps/web').APP_URL,
    )
  })

  // One redis for both: apps/api writes the OAuth state when a sign-in starts
  // and apps/web's callback reads it, so two in-process stores cannot finish
  // one sign-in between them.
  it('points both apps at a redis, which sign-in spans', () => {
    expect(example('apps/api').REDIS_URL).not.toBe('')
    expect(example('apps/web').REDIS_URL).toBe(example('apps/api').REDIS_URL)
  })

  // The web app's renders present this and the API compares it. Two different
  // values is the quiet failure: the API ignores the forwarded address, counts
  // every render against the front end's own, and the only symptom is a 429
  // nobody can reproduce from a browser.
  it('gives both apps the same service token', () => {
    expect(example('apps/api').SERVICE_TOKEN).not.toBe('')
    expect(example('apps/web').SERVICE_TOKEN).toBe(
      example('apps/api').SERVICE_TOKEN,
    )
  })
})

// The replay runs on pg_cron inside the database that stores what it ingests,
// so the schedule is reviewable in the diff and arrives with `supabase db
// push`. A `crons` entry kept beside it would not be a redundant backup: both
// schedules take the same redis ingest lease, so each tick one of them wins
// and the other returns having ingested nothing.
describe('the ingest schedule', () => {
  const MIGRATIONS = 'supabase/migrations'

  /** What pg_cron calls, what the route serves, and what the function is. */
  const REPLAY_PATH = `/${CRON_FUNCTION}`

  function vercelConfig(app: string): {
    crons?: unknown
    functions?: Record<string, { maxDuration?: number }>
  } {
    return JSON.parse(
      readFileSync(resolve(REPO_ROOT, app, 'vercel.json'), 'utf8'),
    )
  }

  function migrationsScheduling(): Array<string> {
    return readdirSync(resolve(REPO_ROOT, MIGRATIONS))
      .filter((name) => name.endsWith('.sql'))
      .filter((name) =>
        readFileSync(resolve(REPO_ROOT, MIGRATIONS, name), 'utf8').includes(
          'cron.schedule',
        ),
      )
  }

  it('is scheduled by Postgres and by no deploy config', () => {
    expect(
      ['apps/api', 'apps/web'].filter((app) => 'crons' in vercelConfig(app)),
    ).toEqual([])
    expect(migrationsScheduling()).toHaveLength(1)
  })

  // Dropping `crons` must not take the long budget with it: the schedule calls
  // the same path over HTTP, and a host that caps a request's duration gives
  // that one the default instead of the five minutes a replay needs. Which is
  // the adapter's business now — asserted on the output it writes, in
  // `apps/api/src/deploy/vercel/build.test.ts` — so what this holds is that
  // the path the schedule calls and the path that gets the budget are one.
  it('gives the path the schedule calls its own function', () => {
    expect(
      readFileSync(resolve(REPO_ROOT, 'apps/api/src/routes/cron.ts'), 'utf8'),
    ).toContain(`path: '${REPLAY_PATH}'`)
    expect(REPLAY_MAX_DURATION_SECONDS).toBe(300)
  })

  it('calls the replay route every five minutes', () => {
    const sql = readFileSync(
      resolve(REPO_ROOT, MIGRATIONS, migrationsScheduling()[0]),
      'utf8',
    )

    expect(sql).toContain("'*/5 * * * *'")
    expect(sql).toContain(REPLAY_PATH)
  })
})

// `VITE_API_BASE_URL` unset is what the code defaults to and what the
// deployment takes (DEPLOY.md §3): the browser's calls are then same-origin, so
// the session cookie needs no `Domain` and `/oauth/*` keeps the atproto client
// id every grant was given to. These rewrites are the whole of what carries
// those calls to the service, and they are the half of the cutover an
// environment variable cannot do — `API_BASE_URL` moves SSR only, so shipping
// without them is a deployment whose first paint renders and whose every
// navigation after it 404s.
describe('the proxied API', () => {
  /** Paths the browser reaches that apps/web answers nothing for at all. */
  const NO_FALLBACK = ['/v1/:path*', '/api/v2/media/:path*']

  function rewrites(): Array<{ source: string; destination: string }> {
    const config: unknown = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'apps/web/vercel.json'), 'utf8'),
    )
    if (
      typeof config !== 'object' ||
      config === null ||
      !('rewrites' in config)
    ) {
      return []
    }
    const { rewrites: declared } = config as { rewrites: unknown }
    if (!Array.isArray(declared)) return []
    return declared.map((entry: unknown) => {
      const { source, destination } = entry as {
        source?: unknown
        destination?: unknown
      }
      return {
        source: typeof source === 'string' ? source : '',
        destination: typeof destination === 'string' ? destination : '',
      }
    })
  }

  it('carries the paths apps/web serves no route for to the service', () => {
    expect(rewrites().map((rewrite) => rewrite.source)).toEqual(
      expect.arrayContaining(NO_FALLBACK),
    )
  })

  // One origin, and not this app's: a rewrite at ourselves is the proxy
  // pointed back at the hole it exists to cover, and `movedToApi` reads that
  // same host comparison to decide a 308 is a loop.
  it('sends every rewrite to a single origin that is not this app', () => {
    const origins = rewrites().map(
      (rewrite) => new URL(rewrite.destination).origin,
    )

    expect(new Set(origins).size).toBe(1)
    expect(origins[0]).not.toContain('//events.onandon.cc')
  })

  it('rewrites each path to the same path', () => {
    for (const { source, destination } of rewrites()) {
      expect(new URL(destination).pathname).toBe(source)
    }
  })
})

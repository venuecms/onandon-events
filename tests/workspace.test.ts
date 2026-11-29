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

// Two resolved copies of zod break @hono/zod-openapi's `instanceof` checks.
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

  const VALUE_IMPORTS =
    /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?from\s+)?'([^']+)'/g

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

  it('points both apps at a redis, which sign-in spans', () => {
    expect(example('apps/api').REDIS_URL).not.toBe('')
    expect(example('apps/web').REDIS_URL).toBe(example('apps/api').REDIS_URL)
  })
})

describe('the ingest schedule', () => {
  const MIGRATIONS = 'supabase/migrations'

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

describe('the proxied API', () => {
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

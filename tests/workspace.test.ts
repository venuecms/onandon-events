import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  REPO_ROOT,
  discoverPackageDirs,
  readManifest,
  workspaceConfig,
  workspaceIncludes,
  workspacePackages,
} from './workspace-layout'

const CATALOGUED = ['typescript', 'vitest', '@types/node']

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
      '@atoll/api',
      '@atoll/web',
      '@atoll/api-client',
      '@atoll/contracts',
      '@atoll/core',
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

  it('runs one vitest over every package', () => {
    const config = readFileSync(resolve(REPO_ROOT, 'vitest.config.ts'), 'utf8')

    expect(config).toContain("'apps/*'")
    expect(config).toContain("'packages/*'")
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

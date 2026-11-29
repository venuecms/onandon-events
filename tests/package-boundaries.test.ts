import { describe, expect, it } from 'vitest'
import { workspacePackages } from './workspace-layout'

const FRONTEND = [
  /^react($|-)/,
  /^@types\/react($|-)/,
  /^@tanstack\//,
  /^vite$/,
  /^@vitejs\//,
  /^tailwindcss$/,
  /^@tailwindcss\//,
]

const NODE_ONLY = [
  /^pg($|-)/,
  /^postgres$/,
  /^ioredis$/,
  /^redis$/,
  /^ws$/,
  /^@electric-sql\//,
  /-node$/,
]

const BOUNDARIES = new Map<
  string,
  { dir: string; forbidden: Array<RegExp>; mayDependOn: Array<string> }
>([
  [
    '@onandon/events-core',
    {
      dir: 'packages/core',
      forbidden: FRONTEND,
      mayDependOn: ['@onandon/events-contracts'],
    },
  ],
  [
    '@onandon/events-api',
    {
      dir: 'apps/api',
      forbidden: FRONTEND,
      mayDependOn: [
        '@onandon/events-core',
        '@onandon/events-contracts',
        '@onandon/events-api-client',
      ],
    },
  ],
  [
    '@onandon/events-contracts',
    {
      dir: 'packages/contracts',
      forbidden: [...FRONTEND, ...NODE_ONLY],
      mayDependOn: [],
    },
  ],
  [
    '@onandon/events-api-client',
    {
      dir: 'packages/api-client',
      forbidden: [...FRONTEND, ...NODE_ONLY],
      mayDependOn: ['@onandon/events-contracts'],
    },
  ],
  [
    '@onandon/events-web',
    {
      dir: 'apps/web',
      forbidden: [],
      mayDependOn: [
        '@onandon/events-core',
        '@onandon/events-api-client',
        '@onandon/events-contracts',
      ],
    },
  ],
])

const PACKAGES = workspacePackages()
const WORKSPACE_NAMES = new Set(
  PACKAGES.map((pkg) => pkg.manifest.name ?? pkg.dir),
)

function dependencyNames(dir: string): Array<string> {
  const manifest = PACKAGES.find((pkg) => pkg.dir === dir)?.manifest
  if (!manifest) throw new Error(`no workspace package at ${dir}`)
  return Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
    ...manifest.optionalDependencies,
  })
}

describe('the boundary table', () => {
  it('judges every package in the workspace', () => {
    expect(
      [...WORKSPACE_NAMES].filter((name) => !BOUNDARIES.has(name)),
    ).toEqual([])
  })

  it('names the package that lives in each directory it points at', () => {
    const mispaired = [...BOUNDARIES].filter(
      ([name, { dir }]) =>
        PACKAGES.find((pkg) => pkg.dir === dir)?.manifest.name !== name,
    )

    expect(mispaired.map(([name]) => name)).toEqual([])
  })
})

for (const [name, { dir, forbidden, mayDependOn }] of BOUNDARIES) {
  describe(name, () => {
    it('depends on nothing its side of the boundary forbids', () => {
      const declared = dependencyNames(dir)

      expect(
        declared.filter((dep) =>
          forbidden.some((pattern) => pattern.test(dep)),
        ),
      ).toEqual([])
    })

    it('points away from the front end', () => {
      const declared = dependencyNames(dir)

      expect(
        declared.filter(
          (dep) => WORKSPACE_NAMES.has(dep) && !mayDependOn.includes(dep),
        ),
      ).toEqual([])
    })
  })
}

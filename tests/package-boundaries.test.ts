import { describe, expect, it } from 'vitest'
import { workspacePackages } from './workspace-layout'

// What the extraction is for: a backend no front-end framework reaches into,
// and schemas and a client that run in a browser as readily as in node.
// Dependencies are the first place either boundary breaks, and a package.json
// is cheap to assert before VEN-1108 onwards start moving code in.

/** Pulls a front end in behind it. */
const FRONTEND = [/^react(-dom)?$/, /^@tanstack\//, /^vite$/, /^@vitejs\//]

/** Cannot be bundled for a browser. */
const NODE_ONLY = [/^pg$/, /^redis$/, /^ws$/, /^@electric-sql\//]

/**
 * What each package may not depend on, and which workspace packages it may.
 * The arrows all point away from the front end: web consumes the API over
 * HTTP through api-client, and nothing consumes web. Every package in the
 * workspace needs an entry, so a new one cannot arrive unjudged.
 */
const BOUNDARIES = new Map<
  string,
  { dir: string; forbidden: Array<RegExp>; mayDependOn: Array<string> }
>([
  [
    '@atoll/core',
    { dir: 'packages/core', forbidden: FRONTEND, mayDependOn: [] },
  ],
  [
    '@atoll/api',
    {
      dir: 'apps/api',
      forbidden: FRONTEND,
      mayDependOn: ['@atoll/core', '@atoll/contracts'],
    },
  ],
  [
    '@atoll/contracts',
    {
      dir: 'packages/contracts',
      forbidden: [...FRONTEND, ...NODE_ONLY],
      mayDependOn: [],
    },
  ],
  [
    '@atoll/api-client',
    {
      dir: 'packages/api-client',
      forbidden: [...FRONTEND, ...NODE_ONLY],
      mayDependOn: ['@atoll/contracts'],
    },
  ],
  [
    '@atoll/web',
    {
      dir: 'apps/web',
      forbidden: [],
      mayDependOn: ['@atoll/api-client', '@atoll/contracts'],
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
  return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
}

describe('the boundary table', () => {
  it('judges every package in the workspace', () => {
    expect(
      [...WORKSPACE_NAMES].filter((name) => !BOUNDARIES.has(name)),
    ).toEqual([])
  })

  it('places every package it judges', () => {
    expect(
      [...BOUNDARIES].filter(([, { dir }]) =>
        PACKAGES.every((pkg) => pkg.dir !== dir),
      ),
    ).toEqual([])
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

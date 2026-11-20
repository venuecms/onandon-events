import { describe, expect, it } from 'vitest'
import { workspacePackages } from './workspace-layout'

// What the extraction is for: a backend no front-end framework reaches into,
// and schemas and a client that run in a browser as readily as in node.
// Dependencies are the first place either boundary breaks, and a package.json
// is cheap to assert before VEN-1108 onwards start moving code in.

/** Pulls a front end in behind it. */
const FRONTEND = [
  /^react($|-)/,
  /^@types\/react($|-)/,
  /^@tanstack\//,
  /^vite$/,
  /^@vitejs\//,
  /^tailwindcss$/,
  /^@tailwindcss\//,
]

/** Cannot be bundled for a browser. `-node` is how such a build is named. */
const NODE_ONLY = [
  /^pg($|-)/,
  /^postgres$/,
  /^ioredis$/,
  /^redis$/,
  /^ws$/,
  /^@electric-sql\//,
  /-node$/,
]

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
    {
      dir: 'packages/core',
      forbidden: FRONTEND,
      // The one arrow out of core, and it points at the leaf: contracts
      // defines every payload the store reads and writes, and core taking
      // its own copy is how the API's schemas and the store's types drift.
      // Never the reverse — contracts stays node-free, and its
      // `mayDependOn` below is empty for that reason.
      mayDependOn: ['@atoll/contracts'],
    },
  ],
  [
    '@atoll/api',
    {
      dir: 'apps/api',
      forbidden: FRONTEND,
      // api-client is a devDependency and points the other way at runtime:
      // the service's suite drives the client against its own router, which
      // is the only thing that proves the two halves of the HTTP contract
      // agree on where each route lives (client-surface.test.ts).
      mayDependOn: ['@atoll/core', '@atoll/contracts', '@atoll/api-client'],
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
      // `@atoll/core` is the interim arrow, not the target one: web's server
      // functions call the backend in-process until the Hono service exists
      // and VEN-1116 points them at it over HTTP. The browser half of what it
      // reaches for belongs in `@atoll/contracts` (VEN-1110). Both are gone
      // from this list by the end of VEN-1106.
      mayDependOn: ['@atoll/core', '@atoll/api-client', '@atoll/contracts'],
    },
  ],
])

const PACKAGES = workspacePackages()
const WORKSPACE_NAMES = new Set(
  PACKAGES.map((pkg) => pkg.manifest.name ?? pkg.dir),
)

// Peers included: autoInstallPeers is on, so a peer is as installed as a
// dependency, and an optional one still resolves when it is there.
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

  // Keyed by name, asserted by directory: a mis-paired entry would leave one
  // package judged twice and another not at all.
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

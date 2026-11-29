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
    '@onandon/events-core',
    {
      dir: 'packages/core',
      forbidden: FRONTEND,
      // The one arrow out of core, and it points at the leaf: contracts
      // defines every payload the store reads and writes, and core taking
      // its own copy is how the API's schemas and the store's types drift.
      // Never the reverse — contracts stays node-free, and its
      // `mayDependOn` below is empty for that reason.
      mayDependOn: ['@onandon/events-contracts'],
    },
  ],
  [
    '@onandon/events-api',
    {
      dir: 'apps/api',
      forbidden: FRONTEND,
      // api-client is a devDependency and points the other way at runtime:
      // the service's suite drives the client against its own router, which
      // is the only thing that proves the two halves of the HTTP contract
      // agree on where each route lives (client-surface.test.ts).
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
      // `@onandon/events-core` is still here, and the manifest is the wrong place to
      // judge it: web reaches the backend over HTTP now, and what it imports
      // from that package is the browser-safe half — the renderers and parsers
      // the API renders the same payloads with. Which modules those are is a
      // question about imports, not about dependencies, and
      // apps/web/src/lib/client-safe-imports.test.ts is what answers it.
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

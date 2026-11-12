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

/** Everything but apps/web — the point of the split is that none of it needs React. */
const WITHOUT_FRONTEND = [
  { name: '@atoll/core', dir: 'packages/core' },
  { name: '@atoll/api', dir: 'apps/api' },
  { name: '@atoll/contracts', dir: 'packages/contracts' },
  { name: '@atoll/api-client', dir: 'packages/api-client' },
]

/** Reaches a browser as well as node. */
const ISOMORPHIC = [
  { name: '@atoll/contracts', dir: 'packages/contracts' },
  { name: '@atoll/api-client', dir: 'packages/api-client' },
]

/**
 * Which workspace packages each one may depend on. The arrows all point away
 * from the front end: web consumes the API over HTTP through api-client, and
 * nothing consumes web.
 */
const ALLOWED_WORKSPACE_DEPS = new Map<string, Array<string>>([
  ['@atoll/core', []],
  ['@atoll/contracts', []],
  ['@atoll/api-client', ['@atoll/contracts']],
  ['@atoll/api', ['@atoll/core', '@atoll/contracts']],
  ['@atoll/web', ['@atoll/api-client', '@atoll/contracts']],
])

const PACKAGES = workspacePackages()

function dependencyNames(dir: string): Array<string> {
  const manifest = PACKAGES.find((pkg) => pkg.dir === dir)?.manifest
  if (!manifest) throw new Error(`no workspace package at ${dir}`)
  return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
}

function matching(
  names: Array<string>,
  patterns: Array<RegExp>,
): Array<string> {
  return names.filter((name) => patterns.some((pattern) => pattern.test(name)))
}

for (const { name, dir } of WITHOUT_FRONTEND) {
  describe(name, () => {
    it('depends on no front-end framework', () => {
      expect(matching(dependencyNames(dir), FRONTEND)).toEqual([])
    })
  })
}

for (const { name, dir } of ISOMORPHIC) {
  describe(name, () => {
    it('depends on nothing node-only, so a browser can run it', () => {
      expect(matching(dependencyNames(dir), NODE_ONLY)).toEqual([])
    })
  })
}

describe('the workspace dependency graph', () => {
  const names = new Set(PACKAGES.map((pkg) => pkg.manifest.name ?? pkg.dir))

  it('leaves no package out of the boundary tables above', () => {
    const covered = new Set(WITHOUT_FRONTEND.map((pkg) => pkg.name))
    covered.add('@atoll/web')

    expect([...names].filter((name) => !covered.has(name))).toEqual([])
  })

  for (const pkg of PACKAGES) {
    it(`points ${pkg.dir} away from the front end`, () => {
      const name = pkg.manifest.name ?? pkg.dir
      const allowed = ALLOWED_WORKSPACE_DEPS.get(name)
      if (!allowed) {
        throw new Error(`${name} has no declared place in the dependency graph`)
      }

      const violations = dependencyNames(pkg.dir).filter(
        (dep) => names.has(dep) && !allowed.includes(dep),
      )

      expect(violations).toEqual([])
    })
  }
})

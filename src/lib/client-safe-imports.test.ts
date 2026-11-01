import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Regression guard for VEN-841: the redis client reached the browser bundle,
// threw `Buffer is not defined` during hydration, and left every dropdown
// and button on the page dead.
//
// The real enforcement is TanStack Start's build-time import protection,
// which fails `vite build` (the path Vercel runs) with a traced import chain
// whenever the client graph reaches a denied specifier or a module marked
// with the `@tanstack/react-start/server-only` poison. These tests only
// assert that that configuration stays in place.

const ROOT = resolve(__dirname, '..', '..')
const SRC = resolve(ROOT, 'src')
const MARKER = '@tanstack/react-start/server-only'

// Node-only packages that must never appear in the client bundle. Must match
// the importProtection specifiers in vite.config.ts.
const SERVER_ONLY_PACKAGES = ['redis', 'ws', 'pg']

function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(SRC, f))
}

// Matches the specifier of static imports and re-exports (including
// multi-line ones — only the `from` clause matters), side-effect imports,
// and dynamic import() calls. Type-only imports are erased from the bundle,
// so they are stripped before matching.
const SPECIFIER_RES = [
  /\bfrom\s*['"]([^'"]+)['"]/g,
  /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]/g,
]

function importedSpecifiers(source: string): string[] {
  const valueSource = source.replace(
    /(?:^|\n)\s*(?:import|export)\s+type\b[\s\S]*?['"][^'"]+['"]/g,
    '',
  )
  return SPECIFIER_RES.flatMap((re) =>
    [...valueSource.matchAll(re)].map((m) => m[1]),
  )
}

describe('server-only import protection', () => {
  it('vite.config.ts denies the node-only packages in the client build', () => {
    const config = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8')
    expect(config).toMatch(/importProtection/)
    for (const pkg of SERVER_ONLY_PACKAGES) {
      expect(config).toContain(`'${pkg}'`)
    }
  })

  // Shared with the plain-node operator scripts, which have no part in the
  // marker's bundler contract. Its node-only imports ('pg', 'redis') are
  // denied specifiers, so the build-time protection still fails `vite build`
  // if it ever reaches the client graph; in-app it is imported only by
  // src/lib/db/ops.ts, which carries the marker.
  const MARKER_EXEMPT = new Set(['lib/db/store-clients.ts'])

  it('every module importing a node-only package carries the server-only marker', () => {
    const offenders: string[] = []
    for (const file of sourceFiles()) {
      if (MARKER_EXEMPT.has(file.slice(SRC.length + 1))) continue
      const source = readFileSync(file, 'utf8')
      const specs = importedSpecifiers(source)
      const usesServerPkg = specs.some(
        (s) =>
          SERVER_ONLY_PACKAGES.includes(s) ||
          s.startsWith('node:') ||
          SERVER_ONLY_PACKAGES.some((p) => s.startsWith(`${p}/`)),
      )
      if (usesServerPkg && !specs.includes(MARKER)) {
        offenders.push(file.slice(SRC.length + 1))
      }
    }
    expect(offenders).toEqual([])
  })

  it('the marker import exists in the installed framework', async () => {
    // If the export ever disappears in an upgrade, the poison silently stops
    // guarding the client build — fail loudly here instead.
    await expect(import(MARKER)).resolves.toBeDefined()
  })
})

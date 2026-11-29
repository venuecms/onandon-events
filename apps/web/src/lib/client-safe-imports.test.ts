import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Import protection fails `vite build` on denied specifiers; this adds the
// per-module rule for @onandon/events-core, whose browser-safe modules share
// a package with the event store.

const SRC = resolve(__dirname, '..')
const ROOT = resolve(SRC, '..')
const CORE_SRC = resolve(ROOT, '../../packages/core/src')
const MARKER = '@tanstack/react-start/server-only'

// Must match the importProtection specifiers in vite.config.ts.
const SERVER_ONLY_PACKAGES = [
  'redis',
  'ws',
  'pg',
  'posthog-node',
  '@electric-sql/pglite',
]

/** Compiled out of the client build by the framework, which no import or marker can show. */
const STRIPPED_BY_THE_FRAMEWORK = new Set([
  'routes/oauth.callback.ts',
  'routes/oauth.client-metadata[.]json.ts',
  'start.ts',
])

function sourceFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(root, f))
}

// Type-only imports are erased from the bundle, so they are stripped before matching.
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

function isServerPackage(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true
  return SERVER_ONLY_PACKAGES.some(
    (pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`),
  )
}

function usesServerPackage(specs: string[]): boolean {
  return specs.some(isServerPackage)
}

function coreModulePath(specifier: string): string | undefined {
  const subpath = specifier.replace(/^@onandon\/events-core\/?/, '')
  const candidates = subpath
    ? [`${subpath}.ts`, join(subpath, 'index.ts')]
    : ['index.ts']
  for (const candidate of candidates) {
    const path = resolve(CORE_SRC, candidate)
    if (existsSync(path)) return path
  }
  return undefined
}

/** Transitively. A specifier that resolves to nothing is ignored (only workspace packages do). */
function reachesServerPackage(
  entry: string,
  seen = new Set<string>(),
): boolean {
  if (seen.has(entry)) return false
  seen.add(entry)
  const specs = importedSpecifiers(readFileSync(entry, 'utf8'))
  if (usesServerPackage(specs)) return true
  return specs
    .filter((spec) => spec.startsWith('.'))
    .some((spec) => {
      const path = resolve(entry, '..', spec)
      return existsSync(path) && reachesServerPackage(path, seen)
    })
}

interface CoreImport {
  file: string
  specifier: string
}

function coreImports(): CoreImport[] {
  const out: CoreImport[] = []
  for (const file of sourceFiles(SRC)) {
    const relative = file.slice(SRC.length + 1)
    const specs = importedSpecifiers(readFileSync(file, 'utf8'))
    if (specs.includes(MARKER)) continue
    if (STRIPPED_BY_THE_FRAMEWORK.has(relative)) continue
    for (const specifier of specs) {
      if (
        specifier === '@onandon/events-core' ||
        specifier.startsWith('@onandon/events-core/')
      ) {
        out.push({ file: relative, specifier })
      }
    }
  }
  return out
}

describe('server-only import protection', () => {
  it('vite.config.ts denies the node-only packages in the client build', () => {
    const config = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8')
    expect(config).toMatch(/importProtection/)
    for (const pkg of SERVER_ONLY_PACKAGES) {
      expect(config).toContain(`'${pkg}'`)
    }
  })

  it('vite.config.ts checks importers inside the workspace packages', () => {
    const config = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8')
    expect(config).toContain("'**/packages/*/src/**'")
  })

  it('every module importing a node-only package carries the server-only marker', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const specs = importedSpecifiers(readFileSync(file, 'utf8'))
      if (usesServerPackage(specs) && !specs.includes(MARKER)) {
        offenders.push(file.slice(SRC.length + 1))
      }
    }
    expect(offenders).toEqual([])
  })

  it('has sources to check, so a bad walk cannot pass vacuously', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(100)
  })

  it('still marks modules server-only, so the poison is live', () => {
    const marked = sourceFiles(SRC).filter((file) =>
      importedSpecifiers(readFileSync(file, 'utf8')).includes(MARKER),
    )
    expect(marked.length).toBeGreaterThan(2)
  })

  it('the marker import exists in the installed framework', async () => {
    await expect(import(MARKER)).resolves.toBeDefined()
  })
})

// `vite build` downlevels syntax but not globals or methods, so a newer API
// ships and throws on first paint.
describe('what the client build is new enough for', () => {
  const TOO_NEW = [
    // Chrome 120 / Safari 17; Vite's target is chrome111/safari16.4.
    { call: 'URL.canParse', instead: "`parsesUrl` in core's config" },
    // Chrome 126 / Safari 18.
    { call: 'URL.parse', instead: "`parseUrl` in core's config" },
  ]

  function clientSources(): Array<{ file: string; source: string }> {
    const out: Array<{ file: string; source: string }> = []
    const seen = new Set<string>()
    const walkCore = (entry: string) => {
      if (seen.has(entry)) return
      seen.add(entry)
      const source = readFileSync(entry, 'utf8')
      out.push({ file: entry.slice(CORE_SRC.length + 1), source })
      for (const spec of importedSpecifiers(source)) {
        if (!spec.startsWith('.')) continue
        const path = resolve(entry, '..', spec)
        if (existsSync(path)) walkCore(path)
      }
    }
    for (const file of sourceFiles(SRC)) {
      const relative = file.slice(SRC.length + 1)
      const source = readFileSync(file, 'utf8')
      const specs = importedSpecifiers(source)
      if (specs.includes(MARKER)) continue
      if (STRIPPED_BY_THE_FRAMEWORK.has(relative)) continue
      out.push({ file: relative, source })
      for (const spec of specs) {
        const path = spec.startsWith('@onandon/events-core')
          ? coreModulePath(spec)
          : undefined
        if (path !== undefined) walkCore(path)
      }
    }
    return out
  }

  const code = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')

  for (const { call, instead } of TOO_NEW) {
    it(`calls no ${call} — use ${instead}`, () => {
      expect(
        clientSources()
          .filter(({ source }) => code(source).includes(`${call}(`))
          .map(({ file }) => file),
      ).toEqual([])
    })
  }

  it('reads core through this app, so the walk is not just app files', () => {
    const files = clientSources().map(({ file }) => file)

    expect(files.length).toBeGreaterThan(100)
    expect(files).toContain('config.ts')
  })
})

describe('the @onandon/events-core boundary', () => {
  it('imports only core modules that reach no node-only package', () => {
    const offenders = coreImports().filter(({ specifier }) => {
      const path = coreModulePath(specifier)
      return path === undefined || reachesServerPackage(path)
    })

    expect(
      offenders.map(({ file, specifier }) => `${file}: ${specifier}`),
    ).toEqual([])
  })

  it('reads core modules this app actually imports', () => {
    expect(coreImports().length).toBeGreaterThan(10)
  })

  it('sees the store, and what it reaches, as off limits', () => {
    const store = coreModulePath('@onandon/events-core/events/store')

    expect(store).toBeDefined()
    expect(reachesServerPackage(store!)).toBe(true)
    expect(
      reachesServerPackage(coreModulePath('@onandon/events-core/cache')!),
    ).toBe(true)
  })

  it('exempts only the three modules the framework strips', () => {
    expect([...STRIPPED_BY_THE_FRAMEWORK].sort()).toEqual([
      'routes/oauth.callback.ts',
      'routes/oauth.client-metadata[.]json.ts',
      'start.ts',
    ])
    for (const file of STRIPPED_BY_THE_FRAMEWORK) {
      expect(existsSync(resolve(SRC, file))).toBe(true)
    }
  })

  // zod is not node-only, so importProtection misses it. The `/primitives`
  // subpath is zod-free; the root entry holds the schemas.
  it('imports no value from the @onandon/events-contracts root, only types', () => {
    const offenders: Array<string> = []
    for (const file of sourceFiles(SRC)) {
      const specs = importedSpecifiers(readFileSync(file, 'utf8'))
      if (specs.includes('@onandon/events-contracts')) {
        offenders.push(file.slice(SRC.length + 1))
      }
    }
    expect(offenders).toEqual([])
  })

  it('re-exports no value from the @onandon/events-contracts root either', () => {
    const offenders: Array<string> = []
    for (const file of sourceFiles(SRC)) {
      const source = readFileSync(file, 'utf8')
      // `{…}` or `*`, not lazy, so one statement cannot run into the next.
      for (const [statement] of source.matchAll(
        /(?:^|\n)export\s+(?!type\b)(?:\{[^}]*\}|\*)\s+from\s+'@onandon\/events-contracts'/g,
      )) {
        offenders.push(`${file.slice(SRC.length + 1)}: ${statement.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Regression guard for VEN-841: the redis client reached the browser bundle,
// threw `Buffer is not defined` during hydration, and left every dropdown and
// button on the page dead.
//
// The enforcement is TanStack Start's build-time import protection, which
// fails `vite build` (the path Vercel runs) with a traced import chain
// whenever the client graph reaches a denied specifier or a module marked with
// the `@tanstack/react-start/server-only` poison. What these tests add is the
// half a specifier list cannot state: this app imports @onandon/events-core, whose
// browser-safe modules (the renderers, the parsers, the display helpers) sit
// in the same package as the event store — so the boundary is not "which
// package" but "which module, and what that module reaches".
//
// Since VEN-1116 every read and write goes over HTTP, so a client module has
// no reason to reach a core module that touches a store. The scan below is
// what says so about the code rather than about the bundle.

const SRC = resolve(__dirname, '..')
const ROOT = resolve(SRC, '..')
const CORE_SRC = resolve(ROOT, '../../packages/core/src')
const MARKER = '@tanstack/react-start/server-only'

// Node-only packages that must never appear in the client bundle. Must match
// the importProtection specifiers in vite.config.ts.
const SERVER_ONLY_PACKAGES = [
  'redis',
  'ws',
  'pg',
  'posthog-node',
  '@electric-sql/pglite',
]

/**
 * Modules the client bundle does not reach, which the framework rather than
 * this app's source is what makes true: a route's `server` block and the Start
 * instance's request middleware are compiled out of the client build. Named
 * here because no marker or import can show it — the one thing that would is
 * the build, and that is what runs importProtection over this list's contents
 * anyway.
 */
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

// Matches the specifier of static imports and re-exports (including
// multi-line ones — only the `from` clause matters), side-effect imports, and
// dynamic import() calls. Type-only imports are erased from the bundle, so
// they are stripped before matching.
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

/** `@onandon/events-core/events/store` → the file it resolves to in that package. */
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

/**
 * Whether a core module reaches a node-only package, through any depth of its
 * own imports.
 *
 * Core's modules import each other by relative path with an explicit `.ts`
 * (its own rule), so the walk is a file walk. A cycle cannot loop it — `seen`
 * is checked before the recursion — and a specifier that resolves to nothing
 * is ignored rather than guessed at: the only ones are the workspace's own
 * packages, none of which is node-only.
 */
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
  /** Repo-relative-ish path of the importer, as a failure reports it. */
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

  // Not a refinement of the above: import protection only checks importers
  // under this app's `src` unless told otherwise, so dropping this pattern
  // makes every module in packages/core invisible to it and a client import of
  // the event store builds clean. Verified by deleting it — the build passed
  // and shipped redis to the browser.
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

  // Not the same fact as the rule above, which the app now satisfies by
  // importing none of those packages at all: this is whether the poison is
  // still carried anywhere, since an upgrade that quietly stopped applying it
  // would leave both scans passing on an unguarded bundle.
  it('still marks modules server-only, so the poison is live', () => {
    const marked = sourceFiles(SRC).filter((file) =>
      importedSpecifiers(readFileSync(file, 'utf8')).includes(MARKER),
    )
    expect(marked.length).toBeGreaterThan(2)
  })

  it('the marker import exists in the installed framework', async () => {
    // If the export ever disappears in an upgrade, the poison silently stops
    // guarding the client build — fail loudly here instead.
    await expect(import(MARKER)).resolves.toBeDefined()
  })
})

// A second thing a specifier list cannot state: an API newer than the browsers
// this client is built for. `vite build` downlevels *syntax* to its target and
// says nothing about globals and methods, so a call like these compiles, ships,
// and throws on the first paint — a blank page rather than a failed read. The
// one that got here was `URL.canParse` in the API base-url reader, read on
// every page whenever the browser calls another origin.
describe('what the client build is new enough for', () => {
  const TOO_NEW = [
    // Vite's `baseline-widely-available` target is chrome111/safari16.4; this
    // needs Chrome 120 / Safari 17.
    { call: 'URL.canParse', instead: "`parsesUrl` in core's config" },
    // Newer still: Chrome 126 / Safari 18.
    { call: 'URL.parse', instead: "`parseUrl` in core's config" },
  ]

  /**
   * Every module the client bundle evaluates: this app's own, minus what the
   * framework strips, plus the core modules they reach — core's browser-safe
   * half is in the same package as the backend, so its source is this app's
   * source for this purpose.
   */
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

  // Comments stripped first, not exempted per file: these modules are where
  // the rule is written down, and a file both explaining it and breaking it is
  // exactly the one to catch.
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
    // The browser-safe half is a dozen renderers and parsers; a walk that
    // found none of them would pass the rule above having checked nothing.
    expect(coreImports().length).toBeGreaterThan(10)
  })

  // Proves the walk can say no — without this, a mistake in `coreModulePath`
  // or in the recursion would make the rule above vacuous.
  it('sees the store, and what it reaches, as off limits', () => {
    const store = coreModulePath('@onandon/events-core/events/store')

    expect(store).toBeDefined()
    expect(reachesServerPackage(store!)).toBe(true)
    // A module whose own imports are clean but whose imports' are not: the
    // boundary is transitive or it is nothing.
    expect(
      reachesServerPackage(coreModulePath('@onandon/events-core/cache')!),
    ).toBe(true)
  })

  // The one arrow left from this app's *server* half into core's: the OAuth
  // routes and the Start instance, which the framework strips from the client
  // build. Asserted so the exemption list cannot quietly grow — a new entry
  // has to be argued for in a diff.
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

  // zod is not node-only, so importProtection cannot catch this one: it just
  // silently lands ~26kB in the browser. Nothing in this app needs a schema
  // any more — the API validates, and the client is typed from the same
  // contracts without running them — so the rule is the whole app's, not just
  // the per-domain `types.ts` files it used to be about.
  //
  // `@onandon/events-contracts/primitives` is the zod-free subpath and is fine to take
  // values from; the root entry is where the schemas are, and that is the
  // whole distinction.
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

  // The same rule stated about re-exports, which `importedSpecifiers` does not
  // see as imports: `export { x } from` puts the value in this app's graph
  // just as surely.
  it('re-exports no value from the @onandon/events-contracts root either', () => {
    const offenders: Array<string> = []
    for (const file of sourceFiles(SRC)) {
      const source = readFileSync(file, 'utf8')
      // The clause is matched as `{…}` or `*` rather than lazily, so one
      // statement cannot run into the next — a value export from the zod-free
      // subpath followed by a type export from the root read as a single
      // offending statement and reported both files.
      for (const [statement] of source.matchAll(
        /(?:^|\n)export\s+(?!type\b)(?:\{[^}]*\}|\*)\s+from\s+'@onandon\/events-contracts'/g,
      )) {
        offenders.push(`${file.slice(SRC.length + 1)}: ${statement.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

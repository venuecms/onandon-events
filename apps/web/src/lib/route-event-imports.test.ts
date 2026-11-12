import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// maplibre is ~900 kB and touches `window` on construction, and /map keeps
// it off every other route through a lazy, client-only mount. An
// innocent-looking import anywhere in the event page's graph undoes that.
// This walk lived in event-location-map.test.tsx until VEN-1044 deleted the
// locator map; the invariant outlived the component, so the guard moved
// here rather than dying with it.
//
// The whole graph, not just the route file. lib/map/style.ts — the one
// module that names maplibre-gl at all — is safe today because its import
// is `import type`, which is erased; what the walk has to notice is the day
// it stops being type-only on a path the event page reaches.
describe("the event page's import graph", () => {
  it('reaches no maplibre renderer from anywhere on it', () => {
    const SRC = resolve(__dirname, '..')
    const ROUTE = resolve(SRC, 'routes/events.$did.$rkey.tsx')

    // `#/x` is this repo's alias for `src/x` (package.json `imports`).
    // Relative specifiers resolve against the importing file. Anything else
    // is a package, which is the thing being tested for.
    function resolveModule(from: string, specifier: string): string | null {
      const base = specifier.startsWith('#/')
        ? resolve(SRC, specifier.slice(2))
        : specifier.startsWith('.')
          ? resolve(dirname(from), specifier)
          : null
      if (base === null) return null
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ]) {
        // isFile, not existsSync: `resolve()` strips a trailing slash, so a
        // directory specifier (`#/lib/map`, were a barrel ever added) matches
        // the bare `base` candidate and the walk reads a directory.
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return candidate
        }
      }
      return null
    }

    // Static value imports only. Type imports are erased by the compiler and
    // never reach a bundle; a dynamic `import()` is its own chunk, which is
    // exactly how /map holds the renderer at arm's length — counting either
    // would make this assert something the bundler does not do.
    //
    // Read through the TypeScript parser, like layout-overflow.test.ts and
    // for the same reason. The regex this replaces stripped type imports
    // with a lazy `[\s\S]*?` reaching for the next string literal, so a type
    // alias with no string in its body (`export type Thing = { a: number }`)
    // swallowed the import after it — dropping that edge, and with it
    // everything the walk would have found behind it. A guard that can lose
    // an edge silently is worse than no guard.
    function valueSpecifiers(file: string, source: string): string[] {
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      )
      const out: string[] = []
      for (const statement of parsed.statements) {
        // A bare `import 'x'` has no clause at all and is a value import.
        if (
          ts.isImportDeclaration(statement) &&
          !statement.importClause?.isTypeOnly &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          out.push(statement.moduleSpecifier.text)
        }
        if (
          ts.isExportDeclaration(statement) &&
          !statement.isTypeOnly &&
          statement.moduleSpecifier &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          out.push(statement.moduleSpecifier.text)
        }
      }
      return out
    }

    const seen = new Set<string>()
    const offenders: string[] = []
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const specifier of valueSpecifiers(
        file,
        readFileSync(file, 'utf8'),
      )) {
        if (/^maplibre-gl(\/|$)/.test(specifier)) {
          offenders.push(`${file} imports ${specifier}`)
          continue
        }
        const next = resolveModule(file, specifier)
        if (next) walk(next)
      }
    }
    walk(ROUTE)

    expect(offenders).toEqual([])
    // The walk reached the page, not just its entry file — a resolver that
    // silently returns null for everything would pass the assertion above.
    expect(seen.size).toBeGreaterThan(10)
    expect(seen).toContain(resolve(SRC, 'components/map-link.tsx'))
    expect(seen).toContain(resolve(SRC, 'lib/map/links.ts'))
  })
})

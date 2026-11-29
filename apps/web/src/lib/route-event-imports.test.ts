import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// maplibre (~900 kB, touches `window`) must stay off the event page's whole
// import graph; /map mounts it lazily.
describe("the event page's import graph", () => {
  it('reaches no maplibre renderer from anywhere on it', () => {
    const SRC = resolve(__dirname, '..')
    const ROUTE = resolve(SRC, 'routes/events.$did.$rkey.tsx')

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
        // isFile, not existsSync: a directory specifier matches the bare `base`.
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return candidate
        }
      }
      return null
    }

    // Static value imports only: type imports are erased and `import()` is its own chunk.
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
    expect(seen.size).toBeGreaterThan(10)
    expect(seen).toContain(resolve(SRC, 'components/map-link.tsx'))
    expect(seen).toContain(resolve(SRC, 'lib/map/links.ts'))
  })
})

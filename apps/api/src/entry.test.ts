import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

function staticImports(path: string): Array<string> {
  const source = ts.createSourceFile(
    path,
    readFileSync(new URL(path, import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const out: Array<string> = []
  source.forEachChild((node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text)
    }
  })
  return out
}

describe('the node entry', () => {
  it('does not import the app statically, so .env is read first', () => {
    expect(staticImports('./entry.node.ts')).not.toContain('./app.ts')
  })

  it('reads the parser correctly, so the guard is not vacuous', () => {
    expect(staticImports('./entry.node.ts')).toContain('./env.ts')
  })
})

describe('the server entries', () => {
  const source = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8')

  it('read the scheme the client used, not the socket', () => {
    expect(source('./entry.node.ts')).toContain('withForwardedProto(request)')
    expect(source('./deploy/vercel/entry.ts')).toContain(
      'withForwardedProto(request)',
    )
  })
})

describe('the build entries', () => {
  it('keep the schema push out of the bundle', () => {
    expect(staticImports('./entry.bundle.ts')).toEqual(['./build.ts'])
    expect(staticImports('./entry.migrate.ts')).toEqual(['./migrate.ts'])
  })
})

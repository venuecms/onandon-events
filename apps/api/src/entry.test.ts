import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// The node entry loads `.env` before it builds the app. Static imports are
// evaluated first whatever order the body is written in, and core modules
// snapshot their variable at module scope (`db/client.ts` reads DATABASE_URL
// there) — so a static import of the app here means the service boots with
// none of the file's configuration, reporting an unconfigured database while
// the file sits right beside it. Nothing about that failure points here,
// which is why it is a guard and not a comment.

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

// Every arrangement this service runs in terminates TLS in front of it, so an
// entry that hands the app the request as it arrived publishes `http://` URLs
// in the feed and the ics documents. The correction is one call and there is
// nothing in a response to show it is missing — `forwarded.test.ts` has the
// behaviour, this says both entries ask for it.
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
  // The bundle writes the server and applies no schema, so a recursive build
  // in another app's deploy can run it harmlessly — and the push is a second
  // command a host runs deliberately. `tests/supabase-deploy.test.ts` is the
  // other half: nothing offers that build the push in the first place.
  it('keep the schema push out of the bundle', () => {
    expect(staticImports('./entry.bundle.ts')).toEqual(['./build.ts'])
    expect(staticImports('./entry.migrate.ts')).toEqual(['./migrate.ts'])
  })
})

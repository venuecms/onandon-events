import { readFileSync, readdirSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './workspace-layout'

// apps/api runs under plain `node`, which strips types rather than compiling
// them. A construct that only erases by generating code — a parameter
// property, an enum, a namespace — is an `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`
// at import time, and it takes the whole service down with it. Every other
// toolchain here compiles, so nothing else notices and the failure arrives as
// a boot that never happens.
//
// Both packages the service loads at runtime, not just its own source: the
// constraint belongs to whatever ends up in that process.
//
// Node's own stripper is the judge, not a list of constructs: the list is
// exactly what would go stale.
const LOADED_BY_THE_API = [
  'apps/api/src',
  'packages/core/src',
  'packages/contracts/src',
]

function sourcesUnder(dir: string): Array<string> {
  const out: Array<string> = []
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) out.push(path)
    }
  }
  walk(join(REPO_ROOT, dir))
  // Tests and the fixtures they import run under vitest, which compiles.
  return out.filter((path) => {
    const name = relative(join(REPO_ROOT, dir), path)
    return !name.endsWith('.test.ts') && !name.startsWith(`test${sep}`)
  })
}

describe('what the api loads is loadable by plain node', () => {
  it('has sources to check, so a bad walk cannot pass this vacuously', () => {
    expect(LOADED_BY_THE_API.flatMap(sourcesUnder).length).toBeGreaterThan(50)
  })

  for (const dir of LOADED_BY_THE_API) {
    it(`${dir} uses no TypeScript that strip-only mode rejects`, () => {
      const offenders = sourcesUnder(dir)
        .filter((path) => {
          try {
            stripTypeScriptTypes(readFileSync(path, 'utf8'), { mode: 'strip' })
            return false
          } catch {
            return true
          }
        })
        .map((path) => relative(REPO_ROOT, path))

      expect(offenders).toEqual([])
    })
  }

  it('catches the construct that broke this, so the guard is not vacuous', () => {
    expect(() =>
      stripTypeScriptTypes(
        'class A { constructor(private readonly b: number) {} }',
        { mode: 'strip' },
      ),
    ).toThrow()
  })
})

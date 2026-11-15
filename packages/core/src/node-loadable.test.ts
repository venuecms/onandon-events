import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SRC, sourceFiles } from './test/source-scan.ts'

// apps/api runs this package under plain `node`, which strips types rather
// than compiling them: a construct that only erases by generating code —
// a parameter property, an enum, a namespace, `declare` on a class field — is
// a `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` at import time. Every other toolchain
// here compiles, so nothing else notices, and the failure arrives as a boot
// that never happens rather than as a test.
//
// Node's own stripper is the judge, not a list of constructs: the list is
// exactly what would go stale.

function loadableFiles(): Array<string> {
  return sourceFiles().filter((file) => {
    const name = relative(SRC, file)
    return !name.endsWith('.test.ts') && !name.startsWith(`test${sep}`)
  })
}

describe('core is loadable by plain node', () => {
  it('has sources to check, so a bad walk cannot pass this vacuously', () => {
    expect(loadableFiles().length).toBeGreaterThan(30)
  })

  it('uses no TypeScript that strip-only mode rejects', () => {
    const offenders = loadableFiles()
      .filter((file) => {
        try {
          stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' })
          return false
        } catch {
          return true
        }
      })
      .map((file) => relative(SRC, file))

    expect(offenders).toEqual([])
  })

  it('catches the construct that broke this, so the guard is not vacuous', () => {
    expect(() =>
      stripTypeScriptTypes(
        'class A { constructor(private readonly b: number) {} }',
        {
          mode: 'strip',
        },
      ),
    ).toThrow()
  })
})

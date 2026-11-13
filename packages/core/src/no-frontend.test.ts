import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  importedSpecifiers,
  parse,
  parseText,
  SRC,
  sourceFiles,
} from './test/source-scan.ts'

// What this package is for: a backend no front-end framework reaches into, so
// a second front end — or none at all, just the Hono service of VEN-1111 —
// can run it. tests/package-boundaries.test.ts asserts the same thing about
// the manifests; this asserts it about the code, which is where it actually
// breaks. A `@tanstack/react-start/server-only` marker left on a module moved
// out of apps/web is the shape to expect: nothing in a manifest notices it.

const FORBIDDEN = [
  { pattern: /^@tanstack\//, why: 'the router and the start runtime' },
  { pattern: /^react($|\/|-)/, why: 'the front-end framework' },
  { pattern: /^vite($|\/)/, why: "the front end's bundler" },
  { pattern: /^@vitejs\//, why: 'a bundler plugin' },
  { pattern: /^tailwindcss($|\/)/, why: 'a stylesheet toolchain' },
]

function specifiersOf(file: string): Array<string> {
  return importedSpecifiers(parse(file))
}

describe('core imports no front end', () => {
  it('has sources to check, so a bad walk cannot pass this vacuously', () => {
    expect(sourceFiles().length).toBeGreaterThan(30)
  })

  for (const { pattern, why } of FORBIDDEN) {
    it(`imports nothing matching ${pattern.source} — ${why}`, () => {
      const offenders = sourceFiles()
        .filter((file) => specifiersOf(file).some((spec) => pattern.test(spec)))
        .map((file) => relative(SRC, file))

      expect(offenders).toEqual([])
    })
  }

  // `vitest` is the one test-only name allowed, and only in the test files
  // and the fixtures under test/: the runner is a devDependency, not
  // something a host of this package loads.
  it('imports vitest only from test files and the fixtures', () => {
    const offenders = sourceFiles()
      .filter(
        (file) =>
          !/\.test\.ts$/.test(file) &&
          !relative(SRC, file).startsWith(`test${sep}`),
      )
      .filter((file) => specifiersOf(file).includes('vitest'))
      .map((file) => relative(SRC, file))

    expect(offenders).toEqual([])
  })

  it('reads a forbidden name in a comment as prose', () => {
    const source = parseText('// react is not imported here\nexport {}\n')
    expect(importedSpecifiers(source)).toEqual([])
  })

  it('still catches a type-only import of a forbidden package', () => {
    const source = parseText("import type { FC } from 'react'\n")
    expect(
      importedSpecifiers(source).some((spec) =>
        FORBIDDEN[1].pattern.test(spec),
      ),
    ).toBe(true)
  })

  // A side-effect import with no bindings, which is the form a `git mv` is
  // most likely to leave behind untouched. Matched as raw text rather than as
  // a specifier so a marker commented out — "// import '…/server-only'" — is
  // caught too; prose about it belongs in this file alone.
  it('carries no server-only marker', () => {
    const offenders = sourceFiles()
      .filter((file) => relative(SRC, file) !== 'no-frontend.test.ts')
      .filter((file) => readFileSync(file, 'utf8').includes('server-only'))
      .map((file) => relative(SRC, file))

    expect(offenders).toEqual([])
  })
})

// Every variable this package reads is declared in config.ts, so a host has
// one file to read. Enforced rather than documented because a bare read is
// worse than untidy here: apps/web's client build still resolves this
// package's pure modules, and `process` does not exist in a browser — a direct
// read in one of them is a ReferenceError on a page, which is the whole reason
// config.ts reaches `process` behind a guard.
describe('core reads the environment only through config.ts', () => {
  const ALLOWED = ['config.ts', 'config.test.ts', 'no-frontend.test.ts']

  it('has no bare process.env read anywhere else', () => {
    const offenders = sourceFiles()
      .map((file) => relative(SRC, file))
      .filter((file) => !ALLOWED.includes(file))
      .filter((file) =>
        /\bprocess\s*\.\s*env\b/.test(readFileSync(join(SRC, file), 'utf8')),
      )

    expect(offenders).toEqual([])
  })

  it('has no import.meta.env read, which is a bundler-only API', () => {
    const offenders = sourceFiles()
      .map((file) => relative(SRC, file))
      .filter((file) => !ALLOWED.includes(file))
      .filter((file) =>
        /\bimport\s*\.\s*meta\s*\.\s*env\b/.test(
          readFileSync(join(SRC, file), 'utf8'),
        ),
      )

    expect(offenders).toEqual([])
  })
})

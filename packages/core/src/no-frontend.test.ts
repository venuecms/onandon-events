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

  // Raw text, so a commented-out marker is caught too.
  it('carries no server-only marker', () => {
    const offenders = sourceFiles()
      .filter((file) => relative(SRC, file) !== 'no-frontend.test.ts')
      .filter((file) => readFileSync(file, 'utf8').includes('server-only'))
      .map((file) => relative(SRC, file))

    expect(offenders).toEqual([])
  })
})

// A bare `process` read in a module apps/web's client build resolves is a
// ReferenceError in the browser.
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

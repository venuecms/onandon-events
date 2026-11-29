import { readFileSync, readdirSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './workspace-layout'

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

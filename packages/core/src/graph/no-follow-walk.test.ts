import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parse,
  parseText,
  SRC,
  sourceFiles,
  stringsIn,
} from '../test/source-scan.ts'

// Nothing on a request path may enumerate the viewer's follow collection: it
// pages at 100, so any budget on it returns the same truncated prefix forever.
const FORBIDDEN = [
  {
    pattern: /app\.bsky\.graph\.getFollows/,
    why: 'cursor-paginated: a budgeted walk can only return a prefix',
  },
  {
    pattern: /app\.bsky\.graph\.follow(?![a-zA-Z])/,
    why: "listing the viewer's own follow records is the same walk",
  },
]

// Matches strings, not source text, so prose (and these fixtures) may name the NSIDs.
function shippedFiles(): string[] {
  return sourceFiles().filter(
    (file) =>
      !relative(SRC, file).startsWith(`test${sep}`) &&
      !/\.test\.ts$/.test(file),
  )
}

function strings(file: string): string[] {
  return stringsIn(parse(file))
}

describe('the follow graph is never walked (VEN-1086)', () => {
  it('has sources to check, so a bad glob cannot pass this vacuously', () => {
    expect(shippedFiles().length).toBeGreaterThan(30)
  })

  for (const { pattern, why } of FORBIDDEN) {
    it(`never reaches for ${pattern.source} — ${why}`, () => {
      const offenders = shippedFiles().filter((file) =>
        strings(file).some((text) => pattern.test(text)),
      )
      expect(offenders).toEqual([])
    })
  }

  it('still asks getRelationships, which is the answer that replaced it', () => {
    expect(strings(join(SRC, 'graph', 'appview.ts'))).toContain(
      '/xrpc/app.bsky.graph.getRelationships?',
    )
  })

  it('reads a comment as prose wherever it sits on the line', () => {
    const source = parseText(
      "const url = '/xrpc/app.bsky.graph.getRelationships' // not app.bsky.graph.getFollows\n",
    )
    expect(
      stringsIn(source).some((text) => FORBIDDEN[0].pattern.test(text)),
    ).toBe(false)
  })

  it('still catches the NSID inside a built URL', () => {
    const source = parseText(
      'const url = `${base}/xrpc/app.bsky.graph.getFollows?limit=100`',
    )
    expect(
      stringsIn(source).some((text) => FORBIDDEN[0].pattern.test(text)),
    ).toBe(true)
  })
})

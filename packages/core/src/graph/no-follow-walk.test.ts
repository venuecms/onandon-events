import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parse,
  parseText,
  SRC,
  sourceFiles,
  stringsIn,
} from '../test/source-scan.ts'

// Regression guard for VEN-1086: nothing on a request path may enumerate the
// viewer's follow collection. Both atproto ways of doing it page at 100, so it
// is a serial walk whose length a stranger sets, and a budget on it silently
// returns the same truncated prefix on every refresh — see
// loadFollowedPublishers for what replaced it.
//
// Re-introducing the walk would read as a performance fix (one call instead of
// twenty-two) while restoring that truncation. Scoped to the two names that can
// only mean the walk: getRelationships and the app's own follow collection are
// both fine and deliberately unmatched.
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

// Strings rather than source text, through the shared parser: an NSID reaches
// the network as one, and the files explaining why the walk is gone have to be
// free to name it in prose. Hand-rolled comment stripping is what
// source-scan.ts exists to replace.
// The fixtures name the forbidden NSIDs on purpose, as does a test asserting
// what the walk must not reach for.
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
    // What the stripped-source version got wrong: a `//` after code on the same
    // line stayed in the text it matched against.
    const source = parseText(
      "const url = '/xrpc/app.bsky.graph.getRelationships' // not app.bsky.graph.getFollows\n",
    )
    expect(
      stringsIn(source).some((text) => FORBIDDEN[0].pattern.test(text)),
    ).toBe(false)
  })

  it('still catches the NSID inside a built URL', () => {
    // The positive control: the forbidden call would reach the network through
    // a template, which is where the real one lives.
    const source = parseText(
      'const url = `${base}/xrpc/app.bsky.graph.getFollows?limit=100`',
    )
    expect(
      stringsIn(source).some((text) => FORBIDDEN[0].pattern.test(text)),
    ).toBe(true)
  })
})

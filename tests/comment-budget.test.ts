import { describe, expect, it } from 'vitest'
import {
  BUDGET,
  LONG_COMMENT_LINES,
  TOTAL,
  areaOf,
  commentBlocks,
  longCommentsByArea,
} from './comment-budget'

const blocks = (text: string) => commentBlocks(text, 'fixture.tsx')

describe('commentBlocks', () => {
  it('measures a run of line comments as one block', () => {
    expect(blocks('// one\n// two\n// three\nconst a = 1\n')).toEqual([
      { line: 1, lines: 3 },
    ])
  })

  it('does not charge a JSDoc for its own delimiters', () => {
    expect(blocks('/**\n * one\n * two\n */\nconst a = 1\n')).toEqual([
      { line: 1, lines: 2 },
    ])
  })

  it('counts the same prose the same in either comment style', () => {
    const slashes = blocks('// one\n// two\n// three\n// four\n')
    const stars = blocks('/**\n * one\n * two\n * three\n * four\n */\n')

    expect(slashes).toEqual([{ line: 1, lines: 4 }])
    expect(stars[0]?.lines).toBe(4)
  })

  it('keeps a run joined across a bare separator line', () => {
    expect(blocks('// one\n//\n// two\n')).toEqual([{ line: 1, lines: 2 }])
  })

  it('splits a run at a blank line', () => {
    expect(blocks('// one\n// two\n\n// three\n')).toEqual([
      { line: 1, lines: 2 },
      { line: 4, lines: 1 },
    ])
  })

  it('splits a run at a line of code', () => {
    expect(blocks('// one\nconst a = 1\n// two\n')).toEqual([
      { line: 1, lines: 1 },
      { line: 3, lines: 1 },
    ])
  })

  it('joins a block comment to the line comments around it', () => {
    expect(blocks('// one\n/* two\n three */\n// four\n')).toEqual([
      { line: 1, lines: 4 },
    ])
  })

  it('ignores lines of a template literal that look like comments', () => {
    const text =
      'const url = `\n//calendar.google.com/one\n//calendar.google.com/two\n//calendar.google.com/three\n`\n'

    expect(blocks(text)).toEqual([])
  })

  it('ignores a block-comment opener owning a line inside a string', () => {
    const text = 'const s = `\n/* one\n * two\n * three */\n`\n'

    expect(blocks(text)).toEqual([])
  })

  it('ignores a comment opener inside JSX text', () => {
    const text = 'const el = (\n  <p>\n    half // half\n  </p>\n)\n'

    expect(blocks(text)).toEqual([])
  })

  it('sees a comment at the tail of a block, below the last statement', () => {
    const text =
      'function f() {\n  run()\n  // one\n  // two\n  // three\n  // four\n}\n'

    expect(blocks(text)).toEqual([{ line: 3, lines: 4 }])
  })

  it('does not charge a JSX comment for its container braces', () => {
    const text =
      'const el = (\n  <p>\n    {/*\n      one\n      two\n      three\n    */}\n  </p>\n)\n'

    expect(blocks(text)).toEqual([{ line: 3, lines: 3 }])
  })

  it('sees a comment in a JSX expression container', () => {
    const text =
      'const el = (\n  <p>\n    {/* one\n      two\n      three\n      four */}\n  </p>\n)\n'

    expect(blocks(text)).toEqual([{ line: 3, lines: 4 }])
  })

  it('sees a comment after the last element of a literal', () => {
    const text = 'const xs = [\n  1,\n  // one\n  // two\n]\n'

    expect(blocks(text)).toEqual([{ line: 3, lines: 2 }])
  })

  it('sees a comment in an empty catch', () => {
    const text = 'try {\n  run()\n} catch {\n  // one\n  // two\n}\n'

    expect(blocks(text)).toEqual([{ line: 4, lines: 2 }])
  })

  it('keeps a run of trailing notes as separate one-line blocks', () => {
    expect(blocks('const a = 1 // note\nconst b = 2 // note\n')).toEqual([
      { line: 1, lines: 1 },
      { line: 2, lines: 1 },
    ])
  })

  it('counts the first line of a comment opened after code', () => {
    const text = 'const t = 5 /* one\n two\n three\n four */\n'

    expect(blocks(text)).toEqual([{ line: 1, lines: 4 }])
  })

  it('counts a long comment passed as an argument', () => {
    const text = 'f(/* one\n two\n three\n four */)\n'

    expect(blocks(text)).toEqual([{ line: 1, lines: 4 }])
  })

  it('reads a .ts generic rather than failing to parse it', () => {
    const text = '// one\nexport const id = <T,>(v: T): T => v\n'
    expect(commentBlocks(text, 'generic.ts')).toEqual([{ line: 1, lines: 1 }])
  })
})

describe('areaOf', () => {
  it('names the package a file sits in', () => {
    expect(areaOf('apps/web/src/lib/x.ts')).toBe('apps/web')
    expect(areaOf('packages/core/src/x.ts')).toBe('packages/core')
    expect(areaOf('tests/x.ts')).toBe('tests')
  })

  it('puts a file belonging to no package at the root', () => {
    expect(areaOf('eslint.config.js')).toBe('root')
    expect(areaOf('apps/vitest.shared.ts')).toBe('root')
    expect(areaOf('packages/tsconfig.base.json')).toBe('root')
  })
})

describe('the comment budget', () => {
  const counted = longCommentsByArea()

  it('covers every area the budget names', () => {
    const uncapped = [...counted.keys()].filter(
      (area) => !Object.hasOwn(BUDGET, area),
    )
    const empty = Object.keys(BUDGET).filter((area) => !counted.has(area))

    expect(
      { uncapped, empty },
      `Give a new area a cap of 0 in BUDGET and shorten what it holds, or ` +
        `drop a cap whose area is gone and lower TOTAL by it.`,
    ).toEqual({ uncapped: [], empty: [] })
  })

  for (const [area, cap] of Object.entries(BUDGET)) {
    it(`keeps ${area} within ${cap} comments over ${LONG_COMMENT_LINES} lines`, () => {
      const found = counted.get(area) ?? []

      const longest = [...found].sort((a, b) => b.lines - a.lines).slice(0, 15)

      expect(
        found.length,
        found.length > cap
          ? `${area} grew to ${found.length} from ${cap}. Shorten what this ` +
              `branch added rather than raising the cap; comments on ` +
              `consecutive lines count as one block. Below are the area's ` +
              `longest, which need not be the new ones — \`git diff\` names ` +
              `those:\n` +
              longest
                .map((at) => `  ${at.file}:${at.line} (${at.lines} lines)`)
                .join('\n')
          : undefined,
      ).toBeLessThanOrEqual(cap)
    })
  }

  it('caps the whole repo, so a move between areas cannot add any', () => {
    const sum = Object.values(BUDGET).reduce((total, cap) => total + cap, 0)

    expect(
      sum,
      `Raising a cap means lowering another by as much. A module moved ` +
        `between areas keeps the total; new comments do not.`,
    ).toBeLessThanOrEqual(TOTAL)
  })

  it('is ratcheted down to what the repo actually holds', () => {
    const held = (area: string) => counted.get(area)?.length ?? 0
    // Against what the repo holds, not against BUDGET, or lowering an area
    // would only then reveal that TOTAL needs lowering too.
    const heldSum = Object.keys(BUDGET).reduce((sum, a) => sum + held(a), 0)
    const slack: Array<[string, number]> = [
      ...Object.entries(BUDGET).filter(([area, cap]) => cap - held(area) > 5),
      ...(TOTAL - heldSum > 5 ? [['TOTAL', TOTAL] as [string, number]] : []),
    ]

    expect(
      slack,
      `Comments were removed without lowering the cap. Set ${slack
        .map(
          ([area]) => `${area} to ${area === 'TOTAL' ? heldSum : held(area)}`,
        )
        .join(', ')}.`,
    ).toEqual([])
  })
})

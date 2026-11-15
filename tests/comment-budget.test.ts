import { describe, expect, it } from 'vitest'
import {
  BUDGET,
  LONG_COMMENT_LINES,
  TOTAL,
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

  it('does not count a comment trailing code', () => {
    expect(blocks('const a = 1 // note\nconst b = 2 // note\n')).toEqual([])
  })

  it('counts the lines a comment trailing code spills onto', () => {
    expect(blocks('const a = 1 /* one\n two\n three */\n')).toEqual([
      { line: 2, lines: 2 },
    ])
  })

  it('reads a .ts generic rather than failing to parse it', () => {
    const text = '// one\nexport const id = <T,>(v: T): T => v\n'
    expect(commentBlocks(text, 'generic.ts')).toEqual([{ line: 1, lines: 1 }])
  })
})

describe('the comment budget', () => {
  const counted = longCommentsByArea()

  it('covers every area the budget names', () => {
    expect([...counted.keys()].sort()).toEqual(Object.keys(BUDGET).sort())
  })

  for (const [area, cap] of Object.entries(BUDGET)) {
    it(`keeps ${area} within ${cap} comments over ${LONG_COMMENT_LINES} lines`, () => {
      const found = counted.get(area) ?? []

      const longest = [...found].sort((a, b) => b.lines - a.lines).slice(0, 15)

      expect(
        found.length,
        found.length > cap
          ? `${area} grew to ${found.length}. Shorten the comments this ` +
              `branch added rather than raising the cap; comments on ` +
              `consecutive lines count as one block. The longest here:\n` +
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
    const slack = Object.entries(BUDGET).filter(
      ([area, cap]) => cap - (counted.get(area)?.length ?? 0) > 5,
    )

    expect(
      slack,
      `Comments were removed without lowering the cap. Set ${slack
        .map(([area]) => `${area} to ${counted.get(area)?.length ?? 0}`)
        .join(', ')}.`,
    ).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { THEME_INIT_SCRIPT, defaultInk, paperContrast } from './theme'

describe('defaultInk', () => {
  it('is the ink the stylesheet actually starts on', () => {
    // These two hexes are a copy of --ink-default, which the picker cannot
    // read at the moment it needs a starting value. Nothing but this held
    // them together: a retune of the token left the swatch opening on a
    // colour the page was not using, and the only other assertion on them —
    // that they contrast with the paper — stays green through that.
    //
    // --ink-default and not --foreground, because it is the token the picker
    // overrides; --foreground is an alias of it until a viewer chooses.
    expect(defaultInk(false)).toBe(cssToken('ink-default', 'light'))
    expect(defaultInk(true)).toBe(cssToken('ink-default', 'dark'))
  })
})

describe('paperContrast', () => {
  it('is high for the default ink in both modes', () => {
    expect(paperContrast(defaultInk(false), false)).toBeGreaterThan(15)
    expect(paperContrast(defaultInk(true), true)).toBeGreaterThan(15)
  })

  it('is low for a pale ink on light and a dark ink on dark', () => {
    expect(paperContrast('#ffd9c2', false)).toBeLessThan(4.5)
    expect(paperContrast('#101030', true)).toBeLessThan(4.5)
  })
})

describe('THEME_INIT_SCRIPT', () => {
  const run = (stored: Record<string, string>) => {
    const style = new Map<string, string>()
    const classes = new Set<string>()
    new Function('localStorage', 'document', THEME_INIT_SCRIPT)(
      { getItem: (key: string) => stored[key] ?? null },
      {
        documentElement: {
          style: { setProperty: (k: string, v: string) => style.set(k, v) },
          dataset: {},
          classList: { add: (c: string) => classes.add(c) },
        },
      },
    )
    return { ink: style.get('--ink'), dark: classes.has('dark') }
  }

  it('applies a stored six-digit hex ink and nothing else', () => {
    expect(run({ 'venue-ink': '#2244cc' }).ink).toBe('#2244cc')
    expect(run({ 'venue-ink': 'red;}body{display:none' }).ink).toBeUndefined()
    expect(run({}).ink).toBeUndefined()
  })

  it('applies dark mode only when stored', () => {
    expect(run({ 'venue-dark': '1' }).dark).toBe(true)
    expect(run({}).dark).toBe(false)
  })
})

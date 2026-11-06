import { describe, expect, it } from 'vitest'
import { DEFAULT_PAPER, PAPER_INIT_SCRIPT, inkContrast } from './paper'

describe('inkContrast', () => {
  it('is high on the default paper and low on a dark colour', () => {
    expect(inkContrast(DEFAULT_PAPER)).toBeGreaterThan(15)
    expect(inkContrast('#101030')).toBeLessThan(4.5)
  })
})

describe('PAPER_INIT_SCRIPT', () => {
  it('only applies a stored value that is a six-digit hex colour', () => {
    const run = (stored: string | null) => {
      const style = new Map<string, string>()
      const dataset: Record<string, string> = {}
      new Function('localStorage', 'document', PAPER_INIT_SCRIPT)(
        { getItem: () => stored },
        {
          documentElement: {
            style: { setProperty: (k: string, v: string) => style.set(k, v) },
            dataset,
          },
        },
      )
      return { paper: style.get('--paper'), marked: 'paper' in dataset }
    }
    expect(run('#ffcc00')).toEqual({ paper: '#ffcc00', marked: true })
    expect(run('red;}body{display:none')).toEqual({
      paper: undefined,
      marked: false,
    })
    expect(run(null)).toEqual({ paper: undefined, marked: false })
  })
})

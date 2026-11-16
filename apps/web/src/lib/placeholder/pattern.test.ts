import { describe, expect, it } from 'vitest'
import { MIN_DOT, placeholderDots } from './pattern'
import { PLACEHOLDER_SIZE } from './render'

const SIZE = PLACEHOLDER_SIZE

const SEEDS = [3, 17, 99, 1121, 2026]
const VARIANTS = [true, false]

const field = (seed: number, variant: boolean) =>
  placeholderDots({ seed, variant, ...SIZE })

describe('placeholderDots', () => {
  it('is deterministic per seed', () => {
    expect(field(1121, true)).toEqual(field(1121, true))
    expect(field(1121, false)).toEqual(field(1121, false))
  })

  it('draws a different field from a different seed or variant', () => {
    expect(field(1, false)).not.toEqual(field(2, false))
    expect(field(1, false)).not.toEqual(field(1, true))
  })

  it('lays down enough dots to read as a dense texture', () => {
    for (const seed of SEEDS) {
      for (const variant of VARIANTS) {
        // Fitted: the current knobs put 9186-12066 dots in a field (measured
        // over 120); retune the knobs and this floor moves too. It sits at
        // four times the pitch the dots landed at first (VEN-1142) — they
        // carry little ink each, so density is what makes the texture read.
        expect(field(seed, variant).length).toBeGreaterThan(7500)
      }
    }
  })

  it('keeps every dot finite and the field reaching every edge', () => {
    for (const variant of VARIANTS) {
      const dots = field(7, variant)
      for (const { diameter, at } of dots) {
        expect(Number.isFinite(diameter)).toBe(true)
        expect(diameter).toBeGreaterThan(0)
        expect(Number.isFinite(at[0])).toBe(true)
        expect(Number.isFinite(at[1])).toBe(true)
      }
      const xs = dots.map(({ at }) => at[0])
      const ys = dots.map(({ at }) => at[1])
      expect(Math.min(...xs)).toBeLessThan(16)
      expect(Math.max(...xs)).toBeGreaterThan(SIZE.width - 16)
      expect(Math.min(...ys)).toBeLessThan(16)
      expect(Math.max(...ys)).toBeGreaterThan(SIZE.height - 16)
    }
  })

  it('never leaves a bald band along an edge', () => {
    // Extreme points reaching the corners cannot see this: a Perlin low
    // landing on one edge empties a long stretch of its band, which reads as
    // an unprinted margin once `mask-size: cover` puts it on a card.
    // KEEP_MIN is the knob that forbids it.
    const DEPTH = 40
    const WINDOW = 160
    for (const seed of SEEDS) {
      for (const variant of VARIANTS) {
        const dots = field(seed, variant)
        const bands: Array<(p: [number, number]) => number | null> = [
          ([x, y]) => (y < DEPTH ? x : null),
          ([x, y]) => (y > SIZE.height - DEPTH ? x : null),
          ([x, y]) => (x < DEPTH ? y : null),
          ([x, y]) => (x > SIZE.width - DEPTH ? y : null),
        ]
        bands.forEach((pick, band) => {
          const run = band < 2 ? SIZE.width : SIZE.height
          const hits = dots
            .map((d) => pick(d.at))
            .filter((h): h is number => h !== null)
          for (let start = 0; start + WINDOW <= run; start += 20) {
            const inked = hits.some((t) => t >= start && t < start + WINDOW)
            expect(inked, `edge ${band} at ${start}`).toBe(true)
          }
        })
      }
    }
  })

  it('keeps the ink fine: dots never crowd out the paper between them', () => {
    for (const seed of SEEDS) {
      for (const variant of VARIANTS) {
        const diameters = field(seed, variant).map((d) => d.diameter)
        expect(Math.min(...diameters)).toBeGreaterThanOrEqual(MIN_DOT)
        // An independent perceptual cap — do not derive it from the knobs.
        expect(Math.max(...diameters)).toBeLessThanOrEqual(4)
        expect(spread(diameters)).toBeGreaterThan(0.5)
      }
    }
  })

  it('clusters: the ink masses into clouds instead of lying uniform', () => {
    const MACRO = 80
    const COLS = SIZE.width / MACRO
    const ROWS = SIZE.height / MACRO
    const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max)
    for (const seed of SEEDS) {
      for (const variant of VARIANTS) {
        const cells = Array.from({ length: COLS * ROWS }, () => 0)
        for (const { at } of field(seed, variant)) {
          cells[
            clamp(Math.floor(at[0] / MACRO), COLS - 1) * ROWS +
              clamp(Math.floor(at[1] / MACRO), ROWS - 1)
          ]++
        }
        const mean = cells.reduce((a, b) => a + b, 0) / cells.length
        const deviation = Math.sqrt(
          cells.reduce((a, b) => a + (b - mean) ** 2, 0) / cells.length,
        )
        // Measured, not derived: a flat keep at this density peaks at 0.14
        // over 400 trials of this exact statistic, and real fields bottom
        // out at 0.27 over 400 — 0.20 splits the gap. Sampling noise alone
        // clears half of it, so do not lower this to make a retune pass.
        expect(deviation / mean).toBeGreaterThan(0.2)
      }
    }
  })
})

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

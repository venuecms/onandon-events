import { describe, expect, it } from 'vitest'
import { MIN_STROKE, placeholderPaths } from './pattern'
import { PLACEHOLDER_SIZE } from './render'

const SIZE = PLACEHOLDER_SIZE

const SEEDS = [3, 17, 99, 1121, 2026]
const ORIENTATIONS = [true, false]

const field = (seed: number, vertical: boolean) =>
  placeholderPaths({ seed, vertical, ...SIZE })

describe('placeholderPaths', () => {
  it('is deterministic per seed', () => {
    expect(field(1121, true)).toEqual(field(1121, true))
    expect(field(1121, false)).toEqual(field(1121, false))
  })

  it('draws a different field from a different seed', () => {
    expect(field(1, false)).not.toEqual(field(2, false))
  })

  it('lays down enough specks to read as a texture', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        // Fitted: the current knobs put 1083-1403 specks in a field
        // (measured over 400); retune the knobs and this floor moves too.
        expect(field(seed, vertical).length).toBeGreaterThan(800)
      }
    }
  })

  it('keeps every speck a speck: nothing long enough to read as a line', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        for (const { points } of field(seed, vertical)) {
          expect(spread(points.map(([x]) => x))).toBeLessThan(14)
          expect(spread(points.map(([, y]) => y))).toBeLessThan(14)
        }
      }
    }
  })

  it('keeps every point finite and the specks reaching every edge', () => {
    for (const vertical of ORIENTATIONS) {
      const paths = field(7, vertical)
      for (const { width, points } of paths) {
        expect(Number.isFinite(width)).toBe(true)
        expect(width).toBeGreaterThan(0)
        for (const [x, y] of points) {
          expect(Number.isFinite(x)).toBe(true)
          expect(Number.isFinite(y)).toBe(true)
        }
      }
      const xs = paths.flatMap((p) => p.points.map(([x]) => x))
      const ys = paths.flatMap((p) => p.points.map(([, y]) => y))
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
      for (const vertical of ORIENTATIONS) {
        const paths = field(seed, vertical)
        const bands: Array<(p: [number, number]) => number | null> = [
          ([x, y]) => (y < DEPTH ? x : null),
          ([x, y]) => (y > SIZE.height - DEPTH ? x : null),
          ([x, y]) => (x < DEPTH ? y : null),
          ([x, y]) => (x > SIZE.width - DEPTH ? y : null),
        ]
        bands.forEach((pick, band) => {
          const run = band < 2 ? SIZE.width : SIZE.height
          const hits = paths
            .map((p) => pick(p.points[0]))
            .filter((h): h is number => h !== null)
          for (let start = 0; start + WINDOW <= run; start += 20) {
            const inked = hits.some((t) => t >= start && t < start + WINDOW)
            expect(inked, `edge ${band} at ${start}`).toBe(true)
          }
        })
      }
    }
  })

  it('keeps the ink fine: specks never crowd out the paper between them', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const widths = field(seed, vertical).map((p) => p.width)
        expect(Math.min(...widths)).toBeGreaterThanOrEqual(MIN_STROKE)
        // An independent perceptual cap — do not derive it from the knobs.
        expect(Math.max(...widths)).toBeLessThanOrEqual(4)
        expect(spread(widths)).toBeGreaterThan(0.5)
      }
    }
  })

  it('clusters: the ink masses into clouds instead of lying uniform', () => {
    const MACRO = 80
    const COLS = SIZE.width / MACRO
    const ROWS = SIZE.height / MACRO
    const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max)
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const cells = Array.from({ length: COLS * ROWS }, () => 0)
        for (const { points } of field(seed, vertical)) {
          const [x, y] = points[0]
          cells[
            clamp(Math.floor(x / MACRO), COLS - 1) * ROWS +
              clamp(Math.floor(y / MACRO), ROWS - 1)
          ]++
        }
        const mean = cells.reduce((a, b) => a + b, 0) / cells.length
        const deviation = Math.sqrt(
          cells.reduce((a, b) => a + (b - mean) ** 2, 0) / cells.length,
        )
        // Measured, not derived: a flat keep at this density peaks at 0.19
        // over 400 trials of this exact statistic, and real fields bottom
        // out at 0.28 over 400 — 0.23 splits the gap. Sampling noise alone
        // clears half of it, so do not lower this to make a retune pass.
        expect(deviation / mean).toBeGreaterThan(0.23)
      }
    }
  })

  it('lies with the grain: every speck stretches along the declared axis', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        for (const { points } of field(seed, vertical)) {
          const dx = spread(points.map(([x]) => x))
          const dy = spread(points.map(([, y]) => y))
          expect(vertical ? dy > dx : dx > dy).toBe(true)
        }
      }
    }
  })
})

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

import { describe, expect, it } from 'vitest'
import { MIN_STROKE, placeholderPaths } from './pattern'
import { PLACEHOLDER_SIZE } from './render'

const SIZE = PLACEHOLDER_SIZE

const SEEDS = [3, 17, 99, 1121, 2026]

describe('placeholderPaths', () => {
  it('is deterministic per seed', () => {
    expect(placeholderPaths({ seed: 1121, ...SIZE })).toEqual(
      placeholderPaths({ seed: 1121, ...SIZE }),
    )
  })

  it('draws a different field from a different seed', () => {
    const a = placeholderPaths({ seed: 1, ...SIZE })
    const b = placeholderPaths({ seed: 2, ...SIZE })
    expect(a).not.toEqual(b)
  })

  it('lays down a stripe field dense enough to read as one', () => {
    for (const seed of SEEDS) {
      const paths = placeholderPaths({ seed, ...SIZE })
      // Spacing tops out at 9px across the field's short side plus the
      // amplitude margins, so even the sparsest drawing clears 70 stripes.
      expect(paths.length).toBeGreaterThan(70)
      for (const path of paths) {
        expect(path.points.length).toBeGreaterThan(1)
      }
    }
  })

  it('keeps every point finite and every stripe spanning the canvas', () => {
    const paths = placeholderPaths({ seed: 7, ...SIZE })
    for (const { width, points } of paths) {
      expect(Number.isFinite(width)).toBe(true)
      expect(width).toBeGreaterThan(0)
      for (const [x, y] of points) {
        expect(Number.isFinite(x)).toBe(true)
        expect(Number.isFinite(y)).toBe(true)
      }
    }
    // The main stripes run edge to edge on one axis — that axis's extremes
    // must reach both sides of the box, or the drawing has a bald margin.
    const xs = paths.flatMap((p) => p.points.map(([x]) => x))
    const ys = paths.flatMap((p) => p.points.map(([, y]) => y))
    const spansX = Math.min(...xs) <= 0 && Math.max(...xs) >= SIZE.width - 8
    const spansY = Math.min(...ys) <= 0 && Math.max(...ys) >= SIZE.height - 8
    expect(spansX || spansY).toBe(true)
  })

  it('keeps the ink fine: strokes never crowd out the paper between them', () => {
    for (const seed of SEEDS) {
      const widths = placeholderPaths({ seed, ...SIZE }).map((p) => p.width)
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(MIN_STROKE)
      // Spacing tops out at 9; past ~0.4 of that a stroke reads as a bar.
      expect(Math.max(...widths)).toBeLessThanOrEqual(4)
    }
  })

  it('bends: the stripes are pronounced waves, not rules', () => {
    for (const seed of SEEDS) {
      const paths = placeholderPaths({ seed, ...SIZE })
      // Across the whole drawing, the cross-axis displacement within a stripe
      // has to move — a field of straight lines means the noise went dead.
      const wobbles = paths.map(({ points }) => {
        const across = points.map(([x, y]) =>
          // Whichever axis varies less within the path is the cross axis.
          spread(points.map(([px]) => px)) < spread(points.map(([, py]) => py))
            ? x
            : y,
        )
        return spread(across)
      })
      // Not just one bent stripe: the typical stripe must sway well past its
      // own 5–9px spacing, or the field reads as combed rather than wavy.
      const sorted = [...wobbles].sort((a, b) => a - b)
      expect(sorted[Math.floor(sorted.length / 2)]).toBeGreaterThan(25)
    }
  })
})

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

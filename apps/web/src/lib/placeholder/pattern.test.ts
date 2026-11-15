import { describe, expect, it } from 'vitest'
import { MIN_STROKE, placeholderPaths, SPACING_MAX } from './pattern'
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
      // The main stripes alone cover the field's short side plus the
      // amplitude margins; branches only ever add to that.
      expect(paths.length).toBeGreaterThan(
        Math.min(SIZE.width, SIZE.height) / SPACING_MAX,
      )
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
      // A perceptual cap, deliberately not derived from the pattern's knobs:
      // a knob retune that pushes strokes into bar territory must fail here.
      expect(Math.max(...widths)).toBeLessThanOrEqual(4)
    }
  })

  it('keeps the ink swaying: dense fields do not flatten to the floor', () => {
    // Branches top out well under this; everything longer is a main stripe.
    const MAIN_STRIPE_POINTS = 40
    for (const seed of SEEDS) {
      const paths = placeholderPaths({ seed, ...SIZE })
      const mains = paths.filter((p) => p.points.length > MAIN_STRIPE_POINTS)
      // A main pinned exactly to MIN_STROKE means a clamp ate its width sway.
      expect(mains.filter((p) => p.width === MIN_STROKE)).toHaveLength(0)
    }
  })

  it('bends: the stripes are pronounced waves, not rules', () => {
    for (const seed of SEEDS) {
      const paths = placeholderPaths({ seed, ...SIZE })
      // The axis that varies less within a stripe is its cross axis, so the
      // smaller spread is the stripe's sway — dead noise would leave it flat.
      const wobbles = paths.map(({ points }) =>
        Math.min(
          spread(points.map(([x]) => x)),
          spread(points.map(([, y]) => y)),
        ),
      )
      // Not just one bent stripe: the typical stripe must sway well past its
      // own spacing, or the field reads as combed rather than wavy.
      wobbles.sort((a, b) => a - b)
      expect(wobbles[Math.floor(wobbles.length / 2)]).toBeGreaterThan(25)
    }
  })
})

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

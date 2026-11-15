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

  it('lays down a stripe field dense enough to read as one', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const paths = field(seed, vertical)
        // A perceptual floor, like the width cap below: fewer stripes than
        // this stops reading as a field no matter where the knobs sit.
        expect(paths.length).toBeGreaterThan(70)
        for (const path of paths) {
          expect(path.points.length).toBeGreaterThan(1)
        }
      }
    }
  })

  it('keeps every point finite and every stripe spanning the canvas', () => {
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
      // The main stripes run edge to edge on one axis — that axis's extremes
      // must reach both sides of the box, or the drawing has a bald margin.
      const xs = paths.flatMap((p) => p.points.map(([x]) => x))
      const ys = paths.flatMap((p) => p.points.map(([, y]) => y))
      const spansX = Math.min(...xs) <= 0 && Math.max(...xs) >= SIZE.width - 8
      const spansY = Math.min(...ys) <= 0 && Math.max(...ys) >= SIZE.height - 8
      expect(spansX || spansY).toBe(true)
    }
  })

  it('keeps the ink fine: strokes never crowd out the paper between them', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const widths = field(seed, vertical).map((p) => p.width)
        expect(Math.min(...widths)).toBeGreaterThanOrEqual(MIN_STROKE)
        // An independent perceptual cap — do not derive it from the knobs.
        expect(Math.max(...widths)).toBeLessThanOrEqual(4)
      }
    }
  })

  it('keeps the ink swaying: dense fields do not flatten to the floor', () => {
    // Branches top out well under this; everything longer is a main stripe.
    const MAIN_STRIPE_POINTS = 40
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const widths = field(seed, vertical)
          .filter((p) => p.points.length > MAIN_STRIPE_POINTS)
          .map((p) => p.width)
        expect(Math.min(...widths)).toBeGreaterThan(MIN_STROKE)
        expect(spread(widths)).toBeGreaterThan(0.2)
      }
    }
  })

  it('bends: the stripes are pronounced waves, not rules', () => {
    for (const seed of SEEDS) {
      for (const vertical of ORIENTATIONS) {
        const paths = field(seed, vertical)
        // The axis that varies less within a stripe is its cross axis, so the
        // smaller spread is the stripe's sway — dead noise would leave it
        // flat.
        const wobbles = paths.map(({ points }) =>
          Math.min(
            spread(points.map(([x]) => x)),
            spread(points.map(([, y]) => y)),
          ),
        )
        // Median, not max: one bent stripe must not carry the field.
        wobbles.sort((a, b) => a - b)
        expect(wobbles[Math.floor(wobbles.length / 2)]).toBeGreaterThan(23)
      }
    }
  })
})

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

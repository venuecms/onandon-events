import { createPerlin2, mulberry32 } from './perlin'

// Pure geometry, no canvas: parallel stripes bent by shared Perlin noise into
// coherent waves, some sending off a drifting branch. The renderer decides
// what a path looks like; tests read the paths in plain node.

export type PlaceholderPath = {
  /** Stroke width in px. */
  width: number
  points: Array<[number, number]>
}

export type PatternOptions = {
  seed: number
  width: number
  height: number
  /** Stripes run top-to-bottom rather than across. */
  vertical: boolean
}

const SAMPLE_STEP = 8

// Stripe spacing bounds in px.
const SPACING_MIN = 5
const SPACING_MAX = 9

// Fractions of the stripe spacing. Past ~0.4 of its gap a stroke reads as a
// bar, not a line.
const INK_BASE = 0.3
const INK_SWAY = 0.12
const BRANCH_INK = 0.6

const OCTAVE = 0.55

// The narrowest card (layout.ts) paints this 480-wide field at ~0.58 scale
// via `mask-size: cover`, so a stroke under ~1.75 here lands below one CSS px
// and washes out at the rest state's 35% opacity.
export const MIN_STROKE = 1.75

export function placeholderPaths({
  seed,
  width,
  height,
  vertical,
}: PatternOptions): PlaceholderPath[] {
  const rng = mulberry32(seed)
  const noise = createPerlin2(Math.floor(rng() * 2 ** 31))

  // Everything below works in (u, v) space — u along a stripe, v across the
  // field — and toXY is the only place that knows which way the stripes run.
  const length = vertical ? height : width
  const breadth = vertical ? width : height
  const toXY = (u: number, v: number): [number, number] =>
    vertical ? [v, u] : [u, v]

  const spacing = SPACING_MIN + rng() * (SPACING_MAX - SPACING_MIN)
  const amplitude = spacing * (5 + rng() * 4)
  // Loose upper bound on the wave's reach past a stripe's base position —
  // undershooting would thin the field's cross-axis edges, and whatever
  // overshoots and never enters the field is culled below.
  const overscan = amplitude * (1 + OCTAVE)
  // The sway fills only the headroom under INK_BASE + INK_SWAY of the gap,
  // so ink never crowds past that fraction even when the floor wins the base.
  const inkBase = Math.max(MIN_STROKE, spacing * INK_BASE)
  const inkHeadroom = Math.max(0, spacing * (INK_BASE + INK_SWAY) - inkBase)
  // `along` sets the wavelength; `across` sets how quickly neighbouring
  // stripes fall out of step — low enough that the field reads as one
  // gesture rather than static.
  const along = 0.005 + rng() * 0.004
  const across = 0.008 + rng() * 0.018

  const paths: PlaceholderPath[] = []
  for (let v = -overscan; v <= breadth + overscan; v += spacing) {
    const sway = noise(v * 0.02, 311.7) / Math.SQRT2 + 0.5
    const lineWidth = inkBase + inkHeadroom * sway
    const line: Array<[number, number]> = []
    for (let u = 0; u <= length; u += SAMPLE_STEP) {
      const wave =
        amplitude * noise(u * along, v * across) +
        amplitude * OCTAVE * noise(u * along * 2.7, v * across * 2.7 + 97.3)
      line.push([u, v + wave])
    }
    paths.push({ width: lineWidth, points: line.map(([u, w]) => toXY(u, w)) })

    if (rng() < 0.3 && line.length > 8) {
      const start = 2 + Math.floor(rng() * (line.length - 8))
      const end = Math.min(line.length, start + 8 + Math.floor(rng() * 20))
      const drift = (rng() < 0.5 ? -1 : 1) * spacing * 0.14
      const branch: Array<[number, number]> = []
      for (let i = start; i < end; i++) {
        const [u, w] = line[i]
        branch.push(toXY(u, w + drift * (i - start)))
      }
      paths.push({
        width: Math.max(MIN_STROKE, lineWidth * BRANCH_INK),
        points: branch,
      })
    }
  }
  // A stroke paints at most half its width plus the round linecap past its
  // points, so an overscanned path with no sample near the field is
  // invisible and not worth emitting.
  const visible = ({ width: stroke, points }: PlaceholderPath) => {
    const m = stroke / 2 + 1
    return points.some(
      ([x, y]) => x >= -m && x <= width + m && y >= -m && y <= height + m,
    )
  }
  return paths.filter(visible)
}

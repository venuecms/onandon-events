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
}

const SAMPLE_STEP = 8

// Stripe spacing bounds in px; the max is exported so the density test can
// derive its floor from the same knob.
const SPACING_MIN = 5
export const SPACING_MAX = 9

// Fractions of the stripe spacing. Past ~0.4 of its gap a stroke reads as a
// bar, not a line.
const INK_BASE = 0.3
const INK_SWAY = 0.12
const BRANCH_INK = 0.6

// Weight of the second, finer wave octave.
const OCTAVE = 0.55

// The narrowest card (layout.ts) paints this 480-wide field at ~0.58 scale
// via `mask-size: cover`, so a stroke under ~1.75 here lands below one CSS px
// and washes out at the rest state's 35% opacity.
export const MIN_STROKE = 1.75

export function placeholderPaths({
  seed,
  width,
  height,
}: PatternOptions): PlaceholderPath[] {
  const rng = mulberry32(seed)
  const noise = createPerlin2(Math.floor(rng() * 2 ** 31))

  // Everything below works in (u, v) space — u along a stripe, v across the
  // field — and toXY is the only place that knows which way the stripes run.
  const vertical = rng() < 0.5
  const length = vertical ? height : width
  const breadth = vertical ? width : height
  const toXY = (u: number, v: number): [number, number] =>
    vertical ? [v, u] : [u, v]

  const spacing = SPACING_MIN + rng() * (SPACING_MAX - SPACING_MIN)
  const amplitude = spacing * (5 + rng() * 4)
  // Perlin is bounded at ±√2/2, so the wave's true reach past a stripe's
  // base position is amplitude · (1 + OCTAVE) · √2/2 — overscanning by less
  // would thin the field at the cross-axis edges.
  const overscan = amplitude * (1 + OCTAVE) * Math.SQRT1_2
  // When the MIN_STROKE floor wins the base ink, the sway fills only the
  // headroom left under INK_BASE + INK_SWAY of the gap: ink never crowds
  // past that fraction, yet dense fields keep their width variation instead
  // of flattening against a clamp.
  const inkBase = Math.max(MIN_STROKE, spacing * INK_BASE)
  const inkHeadroom = spacing * (INK_BASE + INK_SWAY) - inkBase
  // `along` sets the wavelength; `across` sets how quickly neighbouring
  // stripes fall out of step — low enough that the field reads as one
  // gesture rather than static.
  const along = 0.005 + rng() * 0.004
  const across = 0.008 + rng() * 0.018

  // A stroke paints at most half its width plus the round linecap past its
  // points, so anything further beyond a cross-axis edge at every sample is
  // invisible and not worth emitting.
  const culled = (width: number, min: number, max: number) =>
    max < -(width / 2 + 1) || min > breadth + width / 2 + 1

  const paths: PlaceholderPath[] = []
  for (let v = -overscan; v <= breadth + overscan; v += spacing) {
    const sway = noise(v * 0.02, 311.7) / Math.SQRT2 + 0.5
    const lineWidth = inkBase + inkHeadroom * sway
    const line: Array<[number, number]> = []
    let wMin = Infinity
    let wMax = -Infinity
    for (let u = 0; u <= length; u += SAMPLE_STEP) {
      const wave =
        amplitude * noise(u * along, v * across) +
        amplitude * OCTAVE * noise(u * along * 2.7, v * across * 2.7 + 97.3)
      const w = v + wave
      if (w < wMin) wMin = w
      if (w > wMax) wMax = w
      line.push([u, w])
    }
    if (culled(lineWidth, wMin, wMax)) continue
    paths.push({ width: lineWidth, points: line.map(([u, w]) => toXY(u, w)) })

    if (rng() < 0.3 && line.length > 8) {
      const start = 2 + Math.floor(rng() * (line.length - 8))
      const end = Math.min(line.length, start + 8 + Math.floor(rng() * 20))
      const drift = (rng() < 0.5 ? -1 : 1) * spacing * 0.14
      const branchWidth = Math.max(MIN_STROKE, lineWidth * BRANCH_INK)
      const branch: Array<[number, number]> = []
      let bMin = Infinity
      let bMax = -Infinity
      for (let i = start; i < end; i++) {
        const [u, w] = line[i]
        const b = w + drift * (i - start)
        if (b < bMin) bMin = b
        if (b > bMax) bMax = b
        branch.push(toXY(u, b))
      }
      if (!culled(branchWidth, bMin, bMax)) {
        paths.push({ width: branchWidth, points: branch })
      }
    }
  }
  return paths
}

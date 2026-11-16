import { createPerlin2, mulberry32 } from './perlin'

// Pure geometry, no canvas: a jittered grid of round dots, kept or dropped by
// a shared Perlin field so the ink gathers into drifting clouds — the
// cover-scale cousin of the riso-grain tile (styles.css). Dots only, nothing
// directional: anything with length reads as a stroke at card scale.

export type PlaceholderDot = {
  /** Dot diameter in px. */
  diameter: number
  /** Dot centre. */
  at: [number, number]
}

export type PatternOptions = {
  seed: number
  width: number
  height: number
  /** Selects one of two drawing families, so neighbouring pool slots draw
   * from decorrelated fields rather than from one seed sequence. */
  variant: boolean
}

// One candidate dot per cell; the jitter below keeps the lattice from
// showing through the clouds. This pitch is the floor: the narrowest card
// paints it at ~1 CSS px, so halving it again would print the field as a
// flat wash rather than dots.
const CELL = 1.75

// The floor leaves near-bare paper inside the thin parts of a cloud; the
// ceiling keeps even the densest cloud a speckle rather than a solid. The
// one-sided tail bottoms out at KEEP_MIN, not zero: a Perlin low landing on
// the field's edge would otherwise leave a bald band that reads as an
// unprinted margin once `mask-size: cover` puts it on a card.
const KEEP_FLOOR = 0.32
const KEEP_GAIN = 2.2
const KEEP_CEIL = 0.95
const KEEP_MIN = 0.12

// The narrowest card (layout.ts) paints this 480-wide field at ~0.58 scale
// via `mask-size: cover`, so these are roughly 0.9-1.5 CSS px: fine enough
// that the paper still shows between dots at this pitch, heavy enough that
// they do not wash out at the rest state's 35% opacity.
export const MIN_DOT = 1.6
const MAX_DOT = 2.5

export function placeholderDots({
  seed,
  width,
  height,
  variant,
}: PatternOptions): PlaceholderDot[] {
  const rng = mulberry32(variant ? seed ^ 0x9e3779b9 : seed)
  const noise = createPerlin2(Math.floor(rng() * 2 ** 31))
  const n01 = (x: number, y: number) => noise(x, y) / Math.SQRT2 + 0.5

  // Two octaves: `cloud` sets where ink masses, `detail` roughens the cloud
  // edges so they ebb instead of ending on a contour.
  const cloudFreq = 0.006 + rng() * 0.004
  const detailFreq = cloudFreq * 3.1
  const phase = rng() * 256

  const dots: PlaceholderDot[] = []
  for (let y = CELL / 2; y < height; y += CELL) {
    for (let x = CELL / 2; x < width; x += CELL) {
      // Drawn unconditionally so a cell's dot never depends on how many dots
      // the cells before it kept.
      const jx = x + (rng() - 0.5) * CELL
      const jy = y + (rng() - 0.5) * CELL
      const keepRoll = rng()
      const sizeRoll = rng()

      const density =
        0.7 * n01(jx * cloudFreq + phase, jy * cloudFreq) +
        0.3 * n01(jx * detailFreq, jy * detailFreq + 97.3)
      const keep = Math.min(
        KEEP_CEIL,
        Math.max(KEEP_MIN, KEEP_GAIN * (density - KEEP_FLOOR)),
      )
      if (keepRoll >= keep) continue

      dots.push({
        diameter:
          MIN_DOT + (MAX_DOT - MIN_DOT) * (0.55 * density + 0.45 * sizeRoll),
        at: [jx, jy],
      })
    }
  }
  return dots
}

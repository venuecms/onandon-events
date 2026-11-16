import { createPerlin2, mulberry32 } from './perlin'

// Pure geometry, no canvas: a jittered grid of short ink specks, kept or
// dropped by a shared Perlin field so the ink gathers into drifting clouds —
// the cover-scale cousin of the riso-grain tile (styles.css), not a drawing
// of lines.

export type PlaceholderPath = {
  /** Stroke width in px. */
  width: number
  /** One speck: a short segment with round caps. */
  points: [[number, number], [number, number]]
}

export type PatternOptions = {
  seed: number
  width: number
  height: number
  /** Specks lie top-to-bottom rather than across. */
  vertical: boolean
}

// One candidate speck per cell; the jitter below keeps the lattice from
// showing through the clouds.
const CELL = 10

// The floor leaves near-bare paper inside the thin parts of a cloud; the
// ceiling keeps even the densest cloud a speckle rather than a solid. The
// one-sided tail bottoms out at KEEP_MIN, not zero: a Perlin low landing on
// the field's edge would otherwise leave a bald band that reads as an
// unprinted margin once `mask-size: cover` puts it on a card.
const KEEP_FLOOR = 0.32
const KEEP_GAIN = 2.2
const KEEP_CEIL = 0.95
const KEEP_MIN = 0.12

// Speck length along the grain axis, in px. Short enough that nothing reads
// as a line; the density bonus thickens clouds from the inside.
const LEN_BASE = 2
const LEN_ROLL = 6
const LEN_DENSITY = 3

// How far a speck's far end strays off its grain axis. Must stay under half
// the minimum length (LEN_BASE), or a speck lies across the grain instead of
// along it.
const SKEW = 0.9

// The narrowest card (layout.ts) paints this 480-wide field at ~0.58 scale
// via `mask-size: cover`, so a stroke under ~1.75 here lands below one CSS px
// and washes out at the rest state's 35% opacity.
export const MIN_STROKE = 1.75
const MAX_STROKE = 3.6

export function placeholderPaths({
  seed,
  width,
  height,
  vertical,
}: PatternOptions): PlaceholderPath[] {
  const rng = mulberry32(seed)
  const noise = createPerlin2(Math.floor(rng() * 2 ** 31))
  const n01 = (x: number, y: number) => noise(x, y) / Math.SQRT2 + 0.5

  // Two octaves: `cloud` sets where ink masses, `detail` roughens the cloud
  // edges so they ebb instead of ending on a contour.
  const cloudFreq = 0.006 + rng() * 0.004
  const detailFreq = cloudFreq * 3.1
  const phase = rng() * 256

  const paths: PlaceholderPath[] = []
  for (let y = CELL / 2; y < height; y += CELL) {
    for (let x = CELL / 2; x < width; x += CELL) {
      // Drawn unconditionally so a cell's speck never depends on how many
      // specks the cells before it kept.
      const jx = x + (rng() - 0.5) * CELL
      const jy = y + (rng() - 0.5) * CELL
      const keepRoll = rng()
      const lenRoll = rng()
      const widthRoll = rng()
      const skewRoll = rng()

      const density =
        0.7 * n01(jx * cloudFreq + phase, jy * cloudFreq) +
        0.3 * n01(jx * detailFreq, jy * detailFreq + 97.3)
      const keep = Math.min(
        KEEP_CEIL,
        Math.max(KEEP_MIN, KEEP_GAIN * (density - KEEP_FLOOR)),
      )
      if (keepRoll >= keep) continue

      const half = (LEN_BASE + LEN_ROLL * lenRoll + LEN_DENSITY * density) / 2
      const skew = (skewRoll * 2 - 1) * SKEW
      const [dx, dy] = vertical ? [skew, half] : [half, skew]
      paths.push({
        width:
          MIN_STROKE +
          (MAX_STROKE - MIN_STROKE) * (0.55 * density + 0.45 * widthRoll),
        points: [
          [jx - dx, jy - dy],
          [jx + dx, jy + dy],
        ],
      })
    }
  }
  return paths
}

import { createPerlin2, mulberry32 } from './perlin'

export type PlaceholderDot = {
  diameter: number
  at: [number, number]
}

export type PatternOptions = {
  seed: number
  width: number
  height: number
  variant: boolean
}

// The floor: the narrowest card paints this pitch at ~1 CSS px.
const CELL = 1.75

// Bottoms out at KEEP_MIN, not zero: a bald band would read as an unprinted margin.
const KEEP_FLOOR = 0.32
const KEEP_GAIN = 2.2
const KEEP_CEIL = 0.95
const KEEP_MIN = 0.12

// ~0.9-1.5 CSS px at the narrowest card's ~0.58 scale.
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

  const cloudFreq = 0.006 + rng() * 0.004
  const detailFreq = cloudFreq * 3.1
  const phase = rng() * 256

  const dots: PlaceholderDot[] = []
  for (let y = CELL / 2; y < height; y += CELL) {
    for (let x = CELL / 2; x < width; x += CELL) {
      // Drawn unconditionally so a cell's dot never depends on earlier cells' outcomes.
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

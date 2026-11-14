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

  const spacing = 7 + rng() * 7
  const amplitude = spacing * (2 + rng() * 3)
  // `along` sets the wavelength; `across` sets how quickly neighbouring
  // stripes fall out of step — low enough that the field reads as one
  // gesture rather than static.
  const along = 0.0025 + rng() * 0.0045
  const across = 0.008 + rng() * 0.018

  const paths: PlaceholderPath[] = []
  for (let v = -amplitude; v <= breadth + amplitude; v += spacing) {
    const lineWidth = spacing * (0.55 + 0.25 * noise(v * 0.02, 311.7))
    const line: Array<[number, number]> = []
    for (let u = 0; u <= length; u += SAMPLE_STEP) {
      const wave =
        amplitude * noise(u * along, v * across) +
        amplitude * 0.4 * noise(u * along * 2.7, v * across * 2.7 + 97.3)
      line.push([u, v + wave])
    }
    paths.push({ width: lineWidth, points: line.map(([u, w]) => toXY(u, w)) })

    if (rng() < 0.2 && line.length > 8) {
      const start = 2 + Math.floor(rng() * (line.length - 8))
      const end = Math.min(line.length, start + 8 + Math.floor(rng() * 20))
      const drift = (rng() < 0.5 ? -1 : 1) * spacing * 0.14
      const branch: Array<[number, number]> = []
      for (let i = start; i < end; i++) {
        const [u, w] = line[i]
        branch.push(toXY(u, w + drift * (i - start)))
      }
      paths.push({ width: lineWidth * 0.6, points: branch })
    }
  }
  return paths
}

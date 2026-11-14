import { createPerlin2, mulberry32 } from './perlin'

// The drawing behind an imageless event card (VEN-1121): a field of parallel
// stripes bent by Perlin noise, after Bridget Riley's wave paintings — with
// the flow-field sensibility of Casey Reas. Neighbouring lines sample nearby
// noise, so they bend together into coherent waves, and some lines send off a
// drifting branch, which is where the rhizome comes in.
//
// Pure geometry, no canvas: the renderer decides what a path looks like, and
// tests can read the paths in plain node.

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

  // The stripes run the long way or the short way; everything below works in
  // (u, v) space — u along a stripe, v across the field — and maps back at
  // the end.
  const vertical = rng() < 0.5
  const length = vertical ? height : width
  const breadth = vertical ? width : height

  const spacing = 7 + rng() * 7
  const amplitude = spacing * (2 + rng() * 3)
  // Noise frequencies: along the stripe sets the wavelength, across the field
  // sets how quickly neighbouring stripes fall out of step. Low `across`
  // keeps the field reading as one gesture rather than static.
  const along = 0.0025 + rng() * 0.0045
  const across = 0.008 + rng() * 0.018

  const toXY = (u: number, v: number): [number, number] =>
    vertical ? [v, u] : [u, v]

  const paths: PlaceholderPath[] = []
  for (let v = -amplitude; v <= breadth + amplitude; v += spacing) {
    // Stroke width swells and thins smoothly across the field — Riley's
    // alternation of weight — between 0.3 and 0.8 of the stripe spacing.
    const widthAt = spacing * (0.55 + 0.25 * noise(v * 0.02, 311.7))
    const points: Array<[number, number]> = []
    for (let u = 0; u <= length; u += SAMPLE_STEP) {
      const wave =
        amplitude * noise(u * along, v * across) +
        amplitude * 0.4 * noise(u * along * 2.7, v * across * 2.7 + 97.3)
      points.push(toXY(u, v + wave))
    }
    paths.push({ width: widthAt, points })

    if (rng() < 0.2 && points.length > 8) {
      paths.push(
        branch(points, {
          start: 2 + Math.floor(rng() * (points.length - 8)),
          span: 8 + Math.floor(rng() * 20),
          drift: (rng() < 0.5 ? -1 : 1) * spacing * 0.14,
          width: widthAt * 0.6,
          vertical,
        }),
      )
    }
  }
  return paths
}

/** A thinner offshoot that leaves its stripe and drifts across the field. */
function branch(
  points: Array<[number, number]>,
  opts: {
    start: number
    span: number
    drift: number
    width: number
    vertical: boolean
  },
): PlaceholderPath {
  const end = Math.min(points.length, opts.start + opts.span)
  const out: Array<[number, number]> = []
  for (let i = opts.start; i < end; i++) {
    const away = opts.drift * (i - opts.start)
    const [x, y] = points[i]
    out.push(opts.vertical ? [x + away, y] : [x, y + away])
  }
  return { width: opts.width, points: out }
}

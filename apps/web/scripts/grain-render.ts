// Under scripts/ so the native @resvg/resvg-js can never reach a serverless bundle. The amplitude is asserted
// because an earlier grain compiled correctly and was invisible.
import { Resvg } from '@resvg/resvg-js'

/** How much ink one grain tile lays down, as fractions of full opacity. */
export type GrainAmplitude = {
  /** Mean alpha over the tile — how far the tile dirties a flat surface. */
  mean: number
  /** Standard deviation of alpha — how strongly the speckle reads as grain. */
  deviation: number
}

/**
 * How much a pixel's alpha predicts its neighbour's (-1..1): speck size, which amplitude cannot see. The worse
 * axis, not the mean, since `baseFrequency` can streak one axis alone. Wraps because the tile repeats.
 */
export function grainNeighbourCorrelation({
  pixels,
  width,
  height,
}: GrainTile): number {
  const alpha = (x: number, y: number): number =>
    pixels[(y * width + x) * 4 + 3] / 255

  const count = width * height
  let total = 0
  for (let i = 0; i < count; i++) total += pixels[i * 4 + 3] / 255
  const mean = total / count

  let acrossRows = 0
  let downColumns = 0
  let variance = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const here = alpha(x, y) - mean
      acrossRows += here * (alpha((x + 1) % width, y) - mean)
      downColumns += here * (alpha(x, (y + 1) % height) - mean)
      variance += here * here
    }
  }
  if (variance === 0) throw new Error('grainNeighbourCorrelation: a flat tile')
  return Math.max(acrossRows, downColumns) / variance
}

export type GrainTile = {
  /** RGBA, four bytes per pixel, row-major. */
  pixels: Uint8Array
  width: number
  height: number
}

export function grainTile(svg: string): GrainTile {
  const rendered = new Resvg(svg, { background: 'transparent' }).render()
  if (rendered.width * rendered.height === 0) {
    throw new Error('grainTile: the tile rendered empty')
  }
  return {
    pixels: rendered.pixels,
    width: rendered.width,
    height: rendered.height,
  }
}

/** One layer of grain: how opaque it is, and where it reads the tile from. */
export type GrainLayerPlacement = {
  opacity: number
  /** The layer's `[x, y]` offset into the tile, in tile pixels. */
  offset: [number, number]
}

/**
 * The veil per tile position averaged over a `stroke`-wide window (what a glyph is read by), stacking layers per
 * pixel before averaging. A field so text and surface pair at the same positions; the offsets move the answer,
 * which is why theme.test.ts sweeps them.
 */
export function grainStrokeField(
  { pixels, width, height }: GrainTile,
  layers: GrainLayerPlacement[],
  stroke: number,
): Float64Array {
  const alpha = (x: number, y: number): number =>
    pixels[
      (((y % height) + height) % height) * width * 4 +
        (((x % width) + width) % width) * 4 +
        3
    ] / 255

  // Per pixel: the ink left after every layer has printed over the last.
  const stacked = new Float64Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let clear = 1
      for (const { opacity, offset } of layers) {
        clear *= 1 - alpha(x + offset[0], y + offset[1]) * opacity
      }
      stacked[y * width + x] = 1 - clear
    }
  }

  const windows = new Float64Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let total = 0
      for (let j = 0; j < stroke; j++) {
        for (let i = 0; i < stroke; i++) {
          total += stacked[((y + j) % height) * width + ((x + i) % width)]
        }
      }
      windows[y * width + x] = total / (stroke * stroke)
    }
  }
  return windows
}

/** Alpha only: the tile is a mask and `riso-grain` supplies the colour. */
export function grainAmplitude(svg: string): GrainAmplitude {
  const { pixels, width, height } = grainTile(svg)
  const count = width * height

  let total = 0
  const alphas = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const alpha = pixels[i * 4 + 3] / 255
    alphas[i] = alpha
    total += alpha
  }
  const mean = total / count
  let variance = 0
  for (let i = 0; i < count; i++) variance += (alphas[i] - mean) ** 2
  return { mean, deviation: Math.sqrt(variance / count) }
}

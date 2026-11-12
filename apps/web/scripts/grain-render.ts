// Rasterises the riso grain tile so a test can measure it (VEN-1038).
//
// Under scripts/ rather than src/ for the reason icon-render.ts is:
// @resvg/resvg-js is a native module, and nothing under scripts/ can be
// reached from a route, so it can never follow a component into a serverless
// bundle.
//
// Why measure it at all: the grain this replaces was present in the
// stylesheet, compiled correctly, and invisible. Its noise carried a standard
// deviation of 1.3/255 once composited — real, assertable, and about five
// times below the point anyone can see it. Nothing in a unit test or a
// screenshot review catches that, so the amplitude is asserted here.
import { Resvg } from '@resvg/resvg-js'

/** How much ink one grain tile lays down, as fractions of full opacity. */
export type GrainAmplitude = {
  /** Mean alpha over the tile — how far the tile dirties a flat surface. */
  mean: number
  /** Standard deviation of alpha — how strongly the speckle reads as grain. */
  deviation: number
}

/**
 * How much a pixel's alpha predicts its right-hand neighbour's, from -1 to 1.
 *
 * The size of the speck, which no amplitude number sees: a tile of 20px
 * blotches and a tile of 1px specks can carry the same mean and the same
 * deviation, and the first one prints clouds. Adjacent pixels inside a blotch
 * are nearly equal, so this runs to ~1 for them; for grain at about one noise
 * cell per pixel it stays low.
 *
 * The worse of the two axes, not an average over both: `baseFrequency` takes
 * an x/y pair, so `0.9 0.05` is a legal tile of 20px vertical streaks whose
 * rows alone measure as clean as grain. Wrapping at both far edges, because
 * the tile repeats — the column after the last is the first.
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

/** One rasterised grain tile, as straight RGBA. */
export type GrainTile = {
  /** RGBA, four bytes per pixel, row-major. */
  pixels: Uint8Array
  width: number
  height: number
}

/**
 * A grain tile rasterised at 1:1.
 *
 * Separate from the measurement below because the *shape* of the noise is
 * worth asserting on and not just its amplitude: a fine continuous tooth and
 * a sparse spatter of hard specks are different materials on the page, and
 * can be given the same mean and the same deviation. Both have shipped here
 * — the spatter in VEN-1038, the tooth the design actually prints in
 * VEN-1043 — and no summary statistic told them apart.
 */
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
 * The veil at every position on the tile, averaged over a `stroke`-wide
 * window, with one entry in `opacities` per layer of grain stacked there.
 *
 * A field and not a single number, because the caller needs two of these at
 * the *same* positions: text and the surface under it see the same page
 * grain, so a worst case assembled from each one's own quantile is a pairing
 * that never occurs. Index i of two fields is one place on the page.
 *
 * Mean alpha is the right measure for how far the grain dims a whole page and
 * the wrong one for whether a letter stays legible under it: the mean is a
 * veil that sits nowhere in particular, and a per-pixel worst case is the
 * darkest single pixel in the tile, which no reader perceives either. What a
 * glyph is read by is the luminance averaged over its stroke, so that is the
 * window.
 *
 * The stacking is per pixel and *then* averaged, which is the order that
 * matters once there is more than one layer. Compositing two layers' p95s
 * would be a worst case neither of them meets at the same place, and comes
 * out around a fifth of a contrast point pessimistic here.
 *
 * Each layer carries its own offset into the tile, and the caller supplies
 * them because the answer moves with them: the page's layer is fixed to the
 * viewport and a panel's is anchored to the panel, so their relative
 * alignment is whatever the layout happens to produce. Near register the two
 * speckles correlate and the worst windows get darker — enough to move the
 * veiled-AA figure by about 0.06 of contrast — so an arbitrary fixed pair
 * would be reporting one reachable alignment out of many. theme.test.ts
 * sweeps them and takes the worst.
 *
 * Wraps at both edges, because the tile repeats. `stroke` is in tile pixels,
 * which are CSS pixels while mask-size matches the tile's own dimensions —
 * which theme.test.ts asserts.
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

/**
 * The alpha distribution of a grain tile.
 *
 * The tile is a mask: `riso-grain` supplies the colour with
 * `background-color` and lets this document decide only *where* the ink
 * lands, which is what lets one tile serve both modes. So alpha is the whole
 * signal, and the RGB channels carry nothing worth measuring.
 */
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

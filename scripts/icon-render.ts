// Rasterises the Venue mark into the PNGs a home screen needs (VEN-1016).
//
// Under scripts/ rather than src/ on purpose: @resvg/resvg-js is a native
// module, and nothing under scripts/ can be reached from a route, so it can
// never follow the manifest into a serverless bundle. src/lib/pwa/icons.ts
// holds the part the app does import, and stays pure.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { composeAppIcon } from '../src/lib/pwa/icons.ts'

const FAVICON = resolve(import.meta.dirname, '../public/favicon.svg')

/**
 * The single path the Venue mark is drawn with, read off the favicon.
 *
 * The favicon is the one copy of the artwork — `venue-mark.test.tsx` already
 * holds the header's copy to it, and `icons.test.ts` holds the committed
 * PNGs to it, so a revision of the rings has exactly one place to land.
 */
export function markGeometry(): string {
  const svg = readFileSync(FAVICON, 'utf8')
  const paths = [...svg.matchAll(/\sd="([^"]+)"/g)]
  if (paths.length !== 1) {
    throw new Error(
      `markGeometry: expected one path in favicon.svg, found ${paths.length}`,
    )
  }
  return paths[0][1]
}

export function renderAppIcon({
  geometry,
  size,
  markFraction,
}: {
  geometry: string
  size: number
  markFraction: number
}): Buffer {
  const svg = composeAppIcon({ geometry, size, markFraction })
  // The composed document already states its own width and height, so the
  // renderer is told the same number rather than left to pick a dpi.
  return new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'transparent',
  })
    .render()
    .asPng()
}

// Under scripts/ rather than src/: @resvg/resvg-js is a native module, and
// nothing under scripts/ can be reached from a route, so it can never follow
// the manifest into a serverless bundle. src/lib/pwa/icons.ts holds the part
// the app does import, and stays pure.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { composeAppIcon } from '../src/lib/pwa/icons.ts'

const FAVICON = resolve(import.meta.dirname, '../public/favicon.svg')

/**
 * The single path the mark is drawn with, read off the favicon — the one copy
 * of the artwork, which `venue-mark.test.tsx` and `icons.test.ts` both hold
 * their own copies to.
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

import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { ATTRIBUTION, basemapStyle } from './style'

const style = basemapStyle()

// basemapStyle returns maplibre's MapOptions['style'], which also admits
// a URL string and a transform function; narrow to the inline spec the tests
// are about rather than asserting through an unchecked cast.
function spec() {
  if (!style || typeof style !== 'object' || !('layers' in style)) {
    throw new Error('expected an inline style specification')
  }
  return style
}

function rasterSource(id: string) {
  // The spec types `sources` with an index signature, so a missing id would
  // otherwise read as present and fail on a property access instead.
  const sources = spec().sources
  if (!(id in sources)) throw new Error(`no source named ${id}`)
  const source = sources[id]
  if (source.type !== 'raster') {
    throw new Error(`source ${id} is not a raster source`)
  }
  return source
}

describe('basemapStyle', () => {
  it('serves raster tiles from templated https URLs', () => {
    for (const id of ['basemap', 'labels']) {
      const tiles = rasterSource(id).tiles ?? []
      expect(tiles.length).toBeGreaterThan(0)
      for (const url of tiles) {
        expect(url).toMatch(/\{z\}/)
        expect(url).toMatch(/\{x\}/)
        expect(url).toMatch(/\{y\}/)
        expect(url.startsWith('https://')).toBe(true)
      }
    }
  })

  it('does not request tiles from a provider that needs an API key', () => {
    // CARTO's basemaps were the first choice and now stamp
    // "API KEY REQUIRED" across every unkeyed tile. Nothing in the app
    // carries a tile key, so a keyed host silently ruins the map.
    for (const id of ['basemap', 'labels']) {
      for (const url of rasterSource(id).tiles ?? []) {
        expect(url).not.toContain('cartocdn')
        expect(url).not.toMatch(/api[-_]?key/i)
      }
    }
  })

  it('carries the basemap attribution the provider requires', () => {
    // Shipping third-party tiles without their attribution is a licence
    // breach, not a cosmetic omission.
    expect(rasterSource('basemap').attribution).toBe(ATTRIBUTION)
    expect(ATTRIBUTION).toContain('Esri')
    expect(ATTRIBUTION).toContain('OpenStreetMap')
  })

  it('paints the theme background beneath the tiles', () => {
    // Without it, missing or in-flight tiles flash the wrong way against the
    // page. Asserted against --background rather than against a literal: the
    // two have to move together, and VEN-1030 moved them.
    const background = spec().layers.find((l) => l.type === 'background')
    expect(
      background?.type === 'background' &&
        background.paint?.['background-color'],
    ).toBe(cssToken('background'))
  })

  it('requests a basemap in the register of the theme', () => {
    // The page is paper, so the tiles have to be the light canvas. Reaching
    // for Esri's dark sibling here is a one-word edit that leaves the map a
    // near-black hole in a white page, and nothing else would catch it.
    for (const id of ['basemap', 'labels']) {
      for (const url of rasterSource(id).tiles ?? []) {
        expect(url).toContain('Light_Gray')
        expect(url).not.toContain('Dark_Gray')
      }
    }
  })

  it('stacks background, dimmed basemap, then undimmed labels', () => {
    expect(spec().layers.map((l) => l.id)).toEqual([
      'background',
      'basemap',
      'labels',
    ])
    // Place names dimmed along with the base is what makes a dark map
    // unreadable, so labels stay markedly brighter than the base.
    const opacityOf = (id: string) => {
      const layer = spec().layers.find((l) => l.id === id)
      return layer?.type === 'raster'
        ? (layer.paint?.['raster-opacity'] ?? 1)
        : null
    }
    const base = opacityOf('basemap')
    const labels = opacityOf('labels')
    expect(typeof base).toBe('number')
    expect(typeof labels).toBe('number')
    expect(Number(labels)).toBeGreaterThan(Number(base))
  })
})

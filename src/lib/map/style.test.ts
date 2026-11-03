import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { ATTRIBUTION, BASE_TILE_CSS, basemapStyle } from './style'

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

// A raster layer's paint, narrowed: the spec's layer union types `paint`
// per layer kind, so reading a raster property off the union needs the
// discriminant first.
function paint_(layer: { type: 'raster'; paint?: Record<string, unknown> }) {
  return layer.paint ?? {}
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

  it('keeps the CSS dimming in step with the paint', () => {
    // The locator map (VEN-1012) renders the same tiles as <img> and reaches
    // the same shade through CSS, from these same constants. Two conditions
    // the translation rests on, neither of them self-evident and neither
    // visible at the point someone would break it:
    //
    //   - brightness is `value * max` only while raster-brightness-min is at
    //     its default 0, which is to say while the style never sets it;
    //   - saturate(1 + s) is maplibre's factor only for s ≤ 0. The positive
    //     branch is `1 − 1/(1.001 − s)`, a different curve, so flipping the
    //     constant to lighten the basemap would desaturate one map and
    //     saturate the other with nothing on screen to explain it.
    //
    // What this cannot assert is the third condition: saturate() lerps
    // toward Rec.709 luma and the shader toward (r+g+b)/3, which agree only
    // because Esri's dark canvas is near-neutral. That one belongs to the
    // tiles, and the measurement in style.ts is what stands behind it.
    const basemap = spec().layers.find((l) => l.id === 'basemap')
    const paint = basemap?.type === 'raster' ? paint_(basemap) : null
    expect(paint).not.toBeNull()
    expect(paint?.['raster-brightness-min'] ?? 0).toBe(0)
    const saturation = Number(paint?.['raster-saturation'] ?? 0)
    expect(saturation).toBeLessThanOrEqual(0)
    expect(BASE_TILE_CSS.filter).toBe(
      `brightness(${paint?.['raster-brightness-max']}) saturate(${1 + saturation})`,
    )
    expect(BASE_TILE_CSS.opacity).toBe(paint?.['raster-opacity'])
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

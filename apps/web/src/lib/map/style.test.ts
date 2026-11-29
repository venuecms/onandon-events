import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { ATTRIBUTION, basemapStyle } from './style'

const style = basemapStyle()

function spec() {
  if (!style || typeof style !== 'object' || !('layers' in style)) {
    throw new Error('expected an inline style specification')
  }
  return style
}

function rasterSource(id: string) {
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
    // CARTO stamps "API KEY REQUIRED" on unkeyed tiles.
    for (const id of ['basemap', 'labels']) {
      for (const url of rasterSource(id).tiles ?? []) {
        expect(url).not.toContain('cartocdn')
        expect(url).not.toMatch(/api[-_]?key/i)
      }
    }
  })

  it('carries the basemap attribution the provider requires', () => {
    // Third-party tiles without attribution breach the licence.
    expect(rasterSource('basemap').attribution).toBe(ATTRIBUTION)
    expect(ATTRIBUTION).toContain('Esri')
    expect(ATTRIBUTION).toContain('OpenStreetMap')
  })

  it('paints the theme background beneath the tiles', () => {
    const background = spec().layers.find((l) => l.type === 'background')
    expect(
      background?.type === 'background' &&
        background.paint?.['background-color'],
    ).toBe(cssToken('background'))
  })

  it('requests a basemap in the register of the theme', () => {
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

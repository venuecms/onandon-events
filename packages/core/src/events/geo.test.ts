import { describe, expect, it } from 'vitest'
import { DEFAULT_RADIUS_KM, haversineKm } from './filter.ts'
import { GEO_CELL_CAP, geoCellId, geoCellsOf, geoCoveringCells } from './geo.ts'
import type { EventLocation } from './types.ts'

// The grid index's whole contract is that it never loses a match: the cells a
// radius search unions must contain every point the haversine filter would
// accept. These tests pin that as a property, because a covering bug is
// invisible in the feed — the page just silently comes back short.

function at(lat: number, lng: number): EventLocation {
  return { latitude: String(lat), longitude: String(lng) }
}

// Deterministic PRNG: a covering bug that only shows up for one centre in a
// thousand has to fail the same way on every run, or it gets re-run away.
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

describe('geoCellId', () => {
  it('puts a point in one cell, and neighbouring points in neighbouring cells', () => {
    expect(geoCellId(52.5, 13.4)).toBe(geoCellId(52.9, 13.9))
    expect(geoCellId(52.5, 13.4)).not.toBe(geoCellId(53.5, 13.4))
    expect(geoCellId(52.5, 13.4)).not.toBe(geoCellId(52.5, 14.4))
  })

  it('treats the antimeridian as a seam, not a wall', () => {
    // 180 and -180 are the same meridian, so they must land in one cell.
    expect(geoCellId(0, 180)).toBe(geoCellId(0, -180))
    expect(geoCellId(0, 190)).toBe(geoCellId(0, -170))
  })

  it('keeps the poles inside the grid', () => {
    expect(geoCellId(90, 0)).toBe(geoCellId(89.5, 0))
    expect(geoCellId(-90, 0)).toBe(geoCellId(-89.5, 0))
  })
})

describe('geoCellsOf', () => {
  it('indexes every location that carries coordinates, deduped', () => {
    const cells = geoCellsOf([
      at(52.5, 13.4),
      at(52.6, 13.5), // same cell as the first
      at(48.8, 2.3),
      { name: 'No coordinates' },
    ])
    expect(cells).toHaveLength(2)
    expect(cells).toContain(geoCellId(52.5, 13.4))
    expect(cells).toContain(geoCellId(48.8, 2.3))
  })

  it('indexes nothing for an event with no parseable coordinates', () => {
    expect(geoCellsOf([{ name: 'Online' }, { latitude: 'n/a' }])).toEqual([])
  })
})

describe('geoCoveringCells', () => {
  it('covers the centre of the search', () => {
    const cells = geoCoveringCells(52.5, 13.4, 50)
    expect(cells).not.toBeNull()
    expect(cells).toContain(geoCellId(52.5, 13.4))
  })

  it('stays small for the radii a user actually picks', () => {
    // The default search is the hot path; it must not union a plateful of keys
    // to find a city's events. Against the constant rather than a literal, so
    // a later change to the default is measured here too — 100 km (VEN-1100)
    // covers Berlin in 12 cells where 50 took 3, and the bound is the point at
    // which narrowing stops paying, not today's count.
    expect(
      geoCoveringCells(52.5, 13.4, DEFAULT_RADIUS_KM)?.length,
    ).toBeLessThanOrEqual(16)
  })

  it('declines a search too wide to narrow usefully', () => {
    // Beyond the cap the union would cost more than it saves — such a search
    // matches most of the store anyway, so the streaming filter takes it.
    expect(geoCoveringCells(0, 0, 20_000)).toBeNull()
  })

  it('declines a search with no usable centre or radius', () => {
    expect(geoCoveringCells(Number.NaN, 13.4, 50)).toBeNull()
    expect(geoCoveringCells(52.5, Number.NaN, 50)).toBeNull()
    expect(geoCoveringCells(52.5, 13.4, 0)).toBeNull()
    expect(geoCoveringCells(52.5, 13.4, -10)).toBeNull()
  })

  it('never returns more cells than the cap it promises', () => {
    const rand = lcg(7)
    for (let i = 0; i < 300; i++) {
      const lat = rand() * 180 - 90
      const lng = rand() * 360 - 180
      const radiusKm = rand() * 900 + 1
      const cells = geoCoveringCells(lat, lng, radiusKm)
      if (cells) expect(cells.length).toBeLessThanOrEqual(GEO_CELL_CAP)
    }
  })

  it('covers every point the haversine filter would accept', () => {
    const rand = lcg(42)
    for (let i = 0; i < 400; i++) {
      const lat = rand() * 180 - 90
      const lng = rand() * 360 - 180
      const radiusKm = rand() * 600 + 1
      const cells = geoCoveringCells(lat, lng, radiusKm)
      if (!cells) continue
      const covered = new Set(cells)
      // Probe a square of candidate points wider than the search, so the
      // sample straddles the boundary the covering has to get right.
      for (let p = 0; p < 60; p++) {
        const span = radiusKm / 60
        const pLat = lat + (rand() * 4 - 2) * span
        const pLng = lng + (rand() * 4 - 2) * span
        if (Math.abs(pLat) > 90) continue
        const within = haversineKm(lat, lng, pLat, pLng) <= radiusKm
        if (!within) continue
        expect(
          covered.has(geoCellId(pLat, pLng)),
          `(${pLat}, ${pLng}) is within ${radiusKm}km of (${lat}, ${lng}) but its cell was not covered`,
        ).toBe(true)
      }
    }
  })

  it('covers a search that straddles the antimeridian', () => {
    const cells = geoCoveringCells(0, 179.8, 100)
    expect(cells).not.toBeNull()
    const covered = new Set(cells)
    // A point just the other side of the seam is ~45 km away, so it matches —
    // and a grid that stopped at ±180 would not offer its cell.
    expect(haversineKm(0, 179.8, 0, -179.8)).toBeLessThan(100)
    expect(covered.has(geoCellId(0, -179.8))).toBe(true)
  })

  it('declines a search that reaches over a pole', () => {
    // Over the pole and down the far side is the same arc distance, so such a
    // circle spans every meridian: there is no longitude band left to narrow
    // to, and declining sends it to the streaming filter instead of silently
    // dropping the half of the matches on the far side.
    expect(haversineKm(89.5, 0, 89.5, 180)).toBeLessThan(200)
    expect(geoCoveringCells(89.5, 0, 200)).toBeNull()
  })
})

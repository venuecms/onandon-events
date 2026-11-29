import { EARTH_RADIUS_KM, locationCoords } from './filter.ts'
import type { EventLocation } from './types.ts'

// Grid-cell index for the "near me" filter. Candidates are re-verified against
// haversineKm, so the index only has to be a superset. Not redis GEOSEARCH: its
// different geodesic would disagree at the boundary, and it rejects |lat| > 85.05°.

export const GEO_CELL_DEG = 1
const LAT_ROWS = Math.round(180 / GEO_CELL_DEG)
const LNG_COLS = Math.round(360 / GEO_CELL_DEG)

// Past this many cells the search matches so much that the streaming filter
// fills its page anyway, and the union is pure overhead.
export const GEO_CELL_CAP = 256

const DEG = 180 / Math.PI
const RAD = Math.PI / 180

// Clamped rather than dropped, so a garbage latitude stays findable.
function latRow(latDeg: number): number {
  const clamped = Math.min(90, Math.max(-90, latDeg))
  return Math.min(LAT_ROWS - 1, Math.floor((clamped + 90) / GEO_CELL_DEG))
}

// Longitudes wrap: +180 and -180 are one column.
function lngCol(lngDeg: number): number {
  const wrapped = (((lngDeg + 180) % 360) + 360) % 360
  return Math.min(LNG_COLS - 1, Math.floor(wrapped / GEO_CELL_DEG))
}

export function geoCellId(latDeg: number, lngDeg: number): string {
  return `${latRow(latDeg)}:${lngCol(lngDeg)}`
}

// Same rule as the geo filter, so an event is indexed iff the filter could match it.
export function geoCellsOf(locations: EventLocation[]): string[] {
  const out = new Set<string>()
  for (const l of locations) {
    const c = locationCoords(l)
    if (!c) continue
    out.add(geoCellId(c.lat, c.lng))
  }
  return [...out]
}

// null declines to narrow; callers fall back to filtering, which is always safe.
export function geoCoveringCells(
  latDeg: number,
  lngDeg: number,
  radiusKm: number,
): string[] | null {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lngDeg)) return null
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) return null
  const angular = radiusKm / EARTH_RADIUS_KM
  if (angular >= Math.PI / 2) return null

  const lat0 = latDeg * RAD
  const latMin = lat0 - angular
  const latMax = lat0 + angular
  const rowFrom = latRow(latMin * DEG)
  const rowTo = latRow(latMax * DEG)

  // A circle reaching over a pole spans every meridian: nothing to narrow.
  const cosLat = Math.cos(lat0)
  const sinA = Math.sin(angular)
  if (latMax >= Math.PI / 2 || latMin <= -Math.PI / 2 || sinA >= cosLat) {
    return null
  }

  // asin, not a flat cos(lat) division, which under-covers the poleward bulge.
  const dLng = Math.asin(sinA / cosLat) * DEG
  const from = lngCol(lngDeg - dLng)
  const to = lngCol(lngDeg + dLng)
  // The short way round, so a seam-crossing span doesn't walk the whole globe.
  const span = ((to - from + LNG_COLS) % LNG_COLS) + 1
  const cols: number[] = []
  for (let i = 0; i < span; i++) cols.push((from + i) % LNG_COLS)

  const rows = rowTo - rowFrom + 1
  if (rows * cols.length > GEO_CELL_CAP) return null
  const out: string[] = []
  for (let r = rowFrom; r <= rowTo; r++) {
    for (const c of cols) out.push(`${r}:${c}`)
  }
  return out
}

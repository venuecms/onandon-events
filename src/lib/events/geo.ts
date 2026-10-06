import { EARTH_RADIUS_KM, locationCoords } from './filter'
import type { EventLocation } from './types'

// Grid-cell spatial index for the feed's "near me" filter.
//
// The geo filter is "some location of this event is within `radius` km of
// (lat, lng)", by haversine — a predicate only decidable from an event's
// payload, which is what used to force every candidate to be read just to
// serve one page. The grid turns the *narrowing* into a set lookup: every
// coordinate-bearing location is a member of the cell it falls in, and a
// radius search unions the cells its circle touches.
//
// The covering is a strict superset of the circle — a square grid cannot
// tile a disc — so candidates are re-verified with the real haversine
// predicate before anything is returned. That is the point, not a
// shortcoming: the index only has to be *conservative*, so it can never
// change which events a filter matches, and no second notion of "near"
// enters the codebase.
//
// Which is also why this is not redis GEOADD/GEOSEARCH. GEOSEARCH is exact,
// but exact in its own geodesic (a sphere of 6372.797 km) rather than
// haversineKm's (6371 km), so the feed and the map view — which still
// filters in memory — would disagree about events sitting within ~0.03% of
// the radius, invisibly and only at the boundary. And GEOADD *rejects*
// latitudes past the Mercator limit of ±85.05°, so an arctic record would
// fail the write pipeline it rode in on rather than merely widening a
// search.

// Cell side in degrees. A degree of latitude is ~111 km, so a 1° cell holds
// the default 50 km search in a handful of cells per axis while keeping the
// per-event write to a single set in almost every case. Smaller cells would
// narrow harder at the cost of multiplying both the write fan-out and the
// keys a wide search has to union.
export const GEO_CELL_DEG = 1
const LAT_ROWS = Math.round(180 / GEO_CELL_DEG)
const LNG_COLS = Math.round(360 / GEO_CELL_DEG)

// Cells one radius search may union before it stops narrowing and hands the
// whole job to the store's streaming filter. Generous for the radii a user
// can actually pick (50 km is ~6 cells, 500 km is ~160) with a cliff beyond
// that, because the trade inverts: a search wide enough to touch more cells
// than this matches so much of the store that the streaming filter fills its
// page from the first window regardless, and the union would be pure
// overhead.
export const GEO_CELL_CAP = 256

const DEG = 180 / Math.PI
const RAD = Math.PI / 180

// Row of the grid a latitude falls in. Out-of-range values are clamped
// rather than dropped: a record carrying a nonsense latitude is garbage
// either way (haversineKm will return a nonsense distance for it too), and
// clamping keeps it findable from the polar row instead of making it
// invisible to the index while still visible to the filter.
function latRow(latDeg: number): number {
  const clamped = Math.min(90, Math.max(-90, latDeg))
  return Math.min(LAT_ROWS - 1, Math.floor((clamped + 90) / GEO_CELL_DEG))
}

// Column of the grid a longitude falls in. Longitudes wrap, so the
// antimeridian is a seam the grid crosses rather than a wall it stops at:
// +180 and -180 are one column, and a search centred at 179.8° finds the
// cells on the far side of it.
function lngCol(lngDeg: number): number {
  const wrapped = (((lngDeg + 180) % 360) + 360) % 360
  return Math.min(LNG_COLS - 1, Math.floor(wrapped / GEO_CELL_DEG))
}

export function geoCellId(latDeg: number, lngDeg: number): string {
  return `${latRow(latDeg)}:${lngCol(lngDeg)}`
}

// The cells an event occupies — one per distinct cell among its
// coordinate-bearing locations, read by exactly the rule the geo filter uses
// (locationCoords), so an event is indexed if and only if the filter could
// match it.
export function geoCellsOf(locations: EventLocation[]): string[] {
  const out = new Set<string>()
  for (const l of locations) {
    const c = locationCoords(l)
    if (!c) continue
    out.add(geoCellId(c.lat, c.lng))
  }
  return [...out]
}

// Cells whose union contains every point within `radiusKm` of (lat, lng), or
// null when the search cannot be narrowed this way — a nonsense centre or
// radius, or a circle wide enough to need more than GEO_CELL_CAP cells.
// Callers treat null as "no geo narrowing" and fall back to filtering
// payloads, so declining is always safe and never wrong.
export function geoCoveringCells(
  latDeg: number,
  lngDeg: number,
  radiusKm: number,
): string[] | null {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lngDeg)) return null
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) return null
  // Arc the radius subtends. Half the globe or more has no meaningful
  // bounding box left to compute.
  const angular = radiusKm / EARTH_RADIUS_KM
  if (angular >= Math.PI / 2) return null

  const lat0 = latDeg * RAD
  const latMin = lat0 - angular
  const latMax = lat0 + angular
  const rowFrom = latRow(latMin * DEG)
  const rowTo = latRow(latMax * DEG)

  // A circle reaching over a pole spans every meridian, so there is no
  // longitude band to narrow to — and a full row of columns already exceeds
  // the cap below, so this declines rather than enumerating the globe. The
  // three ways to say it are the same condition: the band runs past a pole,
  // or asin's argument leaves [-1, 1].
  const cosLat = Math.cos(lat0)
  const sinA = Math.sin(angular)
  if (latMax >= Math.PI / 2 || latMin <= -Math.PI / 2 || sinA >= cosLat) {
    return null
  }

  // Longitude half-span of the bounding box. The circle's easternmost and
  // westernmost points are where it runs tangent to a meridian, which is not
  // at the centre's own latitude — hence asin, not a flat cos(lat) division,
  // which would under-cover by exactly the sliver that bulges poleward.
  const dLng = Math.asin(sinA / cosLat) * DEG
  const from = lngCol(lngDeg - dLng)
  const to = lngCol(lngDeg + dLng)
  // Walk forward from `from` to `to` the short way round, so a span crossing
  // the seam enumerates across it instead of back through every other column.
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

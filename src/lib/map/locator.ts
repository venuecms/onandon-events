import { haversineKm, usableCoords } from '#/lib/events/filter'
import { SPOT_TOLERANCE_KM } from '#/lib/map/links'
import { MAX_TILE_ZOOM } from '#/lib/map/style'
import type { AddressLine } from '#/lib/map/links'

// The event page's locator map (VEN-1012): where this event is, as a small
// map beside the address a viewer already reads there.
//
// Deliberately not maplibre, which /map uses and which this page could have
// reached for in two lines. maplibre is ~900 kB of WebGL renderer, and a
// locator needs none of it: there is one coordinate, the camera never moves,
// and the viewer's next move is to open their own map program (which the
// address link beside it already does). So this projects the coordinate onto
// a grid of Web Mercator raster tiles — the same Esri service /map requests,
// at the same dimming — and the page renders them as plain <img> elements.
// What that buys, on a page whose cover image is the LCP element:
//
//   - no renderer in the bundle, and no second WebGL context on a content
//     page a viewer reaches from the feed;
//   - the map is in the SSR document, so a cold share-link open has it
//     without waiting for hydration, and `loading="lazy"` still defers the
//     tiles until the section is near the viewport;
//   - nothing to go wrong in a browser without WebGL.
//
// What it costs: no pan and no zoom. For a locator that is the right trade —
// the interactive map is one tap away in the viewer's own map app, and /map
// is the place in this app for a map you move around in.
//
// Pure and client-safe, like its siblings points.ts and links.ts: the
// component is the only part that touches the DOM.

// Tile edge in pixels. Esri's REST tile endpoint serves 256, with no @2x
// variant for these services, so a dense screen renders them a little soft —
// the same softness /map has, since maplibre is given the same 256 px source.
export const TILE_SIZE = 256

// Street scale: close enough to read the block a venue is on, wide enough to
// place it among the streets around it. Addresses are what this map shows, so
// it opens where an address is legible rather than at a city overview.
export const LOCATOR_ZOOM = 15

// The map's own pixel box, and the frame the tiles are computed for. Fixed
// rather than measured: the grid is built on the server, where there is no
// viewport to measure, and a locator has no reason to be a different size
// per device. The element is `w-full` up to this width and clips
// symmetrically below it, so a phone shows the middle of the same frame with
// the pin still centred — one layout, nothing waiting on hydration to be the
// right size, and no second frame to fetch.
//
// Not a saving in tiles, to be exact about it: on a ~358 px column all three
// tile columns still intersect the visible window, so a phone fetches the
// same grid a desktop does. The saving is that there is only ever one grid.
export const LOCATOR_WIDTH = 512
export const LOCATOR_HEIGHT = 256

// How many maps one event page draws. `locations[]` comes off a record
// published by any repo on the network and is capped nowhere, and each map is
// its own grid of tile requests. Two, because the real upper bound in the
// corpus is one venue per record and the case for a second is an aggregator
// repo publishing a record that names two — past that, a page of maps is not
// what a reader of one event wants. Nothing is withheld: every address the
// record carries is still listed and linked above the maps.
export const MAX_LOCATOR_MAPS = 2

// Mercator is undefined at the poles — tan(π/2) is infinite — and every
// renderer clamps at this latitude, which is where the projection's y runs
// off to one world height.
const MERCATOR_MAX_LAT = 85.05112878

// One place the page draws a map of: a line's label and the coordinate it can
// honestly claim. Both coordinates required, where MapTarget has them
// independently optional — a target without them is a text search, and a text
// search has nowhere to put a pin.
export type LocatorTarget = {
  label: string
  lat: number
  lng: number
}

// One tile in the frame. `x`/`y`/`z` address the tile service; `left`/`top`
// place it in the frame, in CSS pixels from the frame's top-left corner, and
// are frequently negative — the grid overhangs the frame on every side.
export type LocatorTile = {
  key: string
  z: number
  x: number
  y: number
  left: number
  top: number
}

export type LocatorFrame = {
  width: number
  height: number
  zoom: number
  tiles: LocatorTile[]
  // Where the coordinate itself sits in the frame. Its centre, to within the
  // half pixel the origin rounding below spends — see there.
  pin: { left: number; top: number }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

// A number the arithmetic below can use, or the default. Separate from
// `spannable` because zoom 0 is a real zoom — the whole world in one tile —
// where a zero width is a frame with no tiles in it.
function finite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback
}

// A frame dimension wide enough to hold a tile. A whole pixel, not merely a
// positive number: the tile range runs to `floor((left + width - 1) / 256)`,
// so a sub-pixel width puts the last column *before* the first and the frame
// comes out with no tiles at all — which is non-null, so every gate
// downstream reads it as a map and the page draws an empty bordered box with
// a tile licence under it. The same shape as the NaN case above.
function spannable(value: number | undefined, fallback: number): number {
  const resolved = finite(value, fallback)
  return resolved >= 1 ? resolved : fallback
}

// Whether a coordinate can be drawn at all. The gate locatorFrame applies
// and the gate locatorTargets selects on — one function, so the page's
// "is there a map here" and the map's own "can I draw this" cannot answer
// differently. Two copies of it meant the route could open a `Where`
// section, with its heading and its rule, over nothing at all.
//
// Three refusals, the same the rest of the app makes: `0,0` is this corpus's
// missing-coordinate sentinel rather than a venue in the Atlantic, an
// out-of-range value is a malformed record, and NaN passes every bounds
// comparison (all comparisons against it are false) — reaching Math.tan it
// would spread NaN through every tile index, so finiteness is checked
// separately from usableCoords.
function drawableCoords(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  return usableCoords(lat, lng)
}

// A tile URL from a template. Substituted by name: Esri's REST path is
// `{z}/{y}/{x}`, row before column, which is the reverse of the XYZ order
// every other tile host uses. Reading the template positionally would mirror
// the map about the equator — the trap VEN-849 hit when it first wired this
// service up, and the reason both orders are pinned by a test.
export function tileUrl(
  template: string,
  z: number,
  x: number,
  y: number,
): string {
  const values: Record<string, number> = { z, x, y }
  // The pattern enumerates the keys, so the lookup cannot miss — and a
  // placeholder this does not know (`{ratio}` on a provider that serves @2x
  // tiles) is left alone rather than replaced with `undefined`.
  return template.replace(/\{[zxy]\}/g, (match) =>
    String(values[match.slice(1, -1)]),
  )
}

// The tiles that cover a frame centred on one coordinate, or null when no map
// should be drawn for it (see drawableCoords for which coordinates those are).
export function locatorFrame(
  lat: number,
  lng: number,
  options: { zoom?: number; width?: number; height?: number } = {},
): LocatorFrame | null {
  if (!drawableCoords(lat, lng)) return null

  // Clamped at both ends and to a whole level. Past the top the service
  // serves nothing and a plain <img> has no overzoom to fall back on (where
  // maplibre would have stretched the last level it has). Below zero there
  // are no tiles either, and a fractional zoom is worse than both: `2 ** 0.5`
  // tiles across gives fractional tile *indices*, so every URL 404s and the
  // map comes out an empty box with a tile licence under it.
  //
  // Non-finite falls back to the default rather than clamping, because there
  // is nothing to clamp NaN to: it survives Math.min, Math.max and
  // Math.trunc alike, and `2 ** NaN` ends in a frame with no tiles and a pin
  // at `left: NaNpx` — a non-null answer, so every gate downstream reads it
  // as a map. The same reasoning as the coordinate gate above, which is why
  // NaN is checked there too instead of being left to the bounds.
  const zoom = Math.max(
    0,
    Math.trunc(Math.min(finite(options.zoom, LOCATOR_ZOOM), MAX_TILE_ZOOM)),
  )
  const width = spannable(options.width, LOCATOR_WIDTH)
  const height = spannable(options.height, LOCATOR_HEIGHT)
  const columns = 2 ** zoom
  const worldSize = columns * TILE_SIZE

  // Web Mercator, in world pixels at this zoom. Latitude clamps to the
  // projection's limit rather than being refused: ±90° is a real coordinate,
  // and the honest answer is a map as far north as a Mercator map goes.
  const clamped = Math.min(Math.max(lat, -MERCATOR_MAX_LAT), MERCATOR_MAX_LAT)
  const radians = (clamped * Math.PI) / 180
  const worldX = ((lng + 180) / 360) * worldSize
  const worldY =
    ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) *
    worldSize

  // The frame's origin, rounded to whole pixels, so every tile offset is a
  // whole number too. A tile at a fractional offset is filtered rather than
  // blitted: the labels go soft and the seams shimmer. The rounding owes the
  // coordinate up to half a pixel — ~1.2 m at this zoom and Stockholm's
  // latitude — and the pin, computed against the rounded origin below, is
  // where that half pixel goes.
  //
  // Whole *within the frame*, which is as far as this can reach. The frame
  // itself is centred in its container by the component, so on a container
  // of odd width (a 361 px content box on a 393 px phone) it lands on a half
  // pixel and the whole grid is resampled with it. Nothing here can fix
  // that: the container's width is a layout result, unknown to a server
  // render, and measuring it client-side would trade a half pixel of
  // softness for a second layout pass and a hydration flash.
  const left = Math.round(worldX - width / 2)
  const top = Math.round(worldY - height / 2)

  const tiles: LocatorTile[] = []
  const lastColumn = Math.floor((left + width - 1) / TILE_SIZE)
  const lastRow = Math.floor((top + height - 1) / TILE_SIZE)
  for (let row = Math.floor(top / TILE_SIZE); row <= lastRow; row++) {
    // Rows do not wrap: there is no tile above row 0 or below the last one,
    // and asking for one is a 404 per tile. The frame around a coordinate at
    // the top of the projection is genuinely missing a band, which the themed
    // background fills.
    if (row < 0 || row >= columns) continue
    for (
      let column = Math.floor(left / TILE_SIZE);
      column <= lastColumn;
      column++
    ) {
      // Columns do wrap, because longitude does: a frame centred just west of
      // the antimeridian reaches column `columns`, which is column 0 one
      // world over. Clamping instead would end the map in a band of
      // background at the one place it most needs to be continuous.
      //
      // Keyed on the unwrapped column, so the two sides of the seam stay
      // distinct positions. At zoom 0–1 the world is narrower than the frame
      // and one tile index really does appear in several columns; keyed on
      // the wrapped index they would collide as React keys.
      tiles.push({
        key: `${column},${row}`,
        z: zoom,
        x: ((column % columns) + columns) % columns,
        y: row,
        left: column * TILE_SIZE - left,
        top: row * TILE_SIZE - top,
      })
    }
  }

  return {
    width,
    height,
    zoom,
    tiles,
    // Two decimals: the pin's offset is a float and goes straight into a
    // style attribute, where `256.44521073810756px` is seventeen digits of
    // document for a hundredth of a pixel — about two centimetres on the
    // ground at this zoom.
    pin: { left: round2(worldX - left), top: round2(worldY - top) },
  }
}

// The places on an event worth drawing a map of, in record order.
//
// A projection of addressLines' output rather than of `locations[]`, which is
// the whole reason this is a few lines: addressLines has already folded a
// record's geo half into the address line it belongs to, and has already
// refused to when which line that is cannot be told. So "the lines that carry
// a coordinate" is a question that has an answer here, where `locations[]`
// alone only has entries. See lib/map/links.ts for what that fold costs and
// why it is worth it.
//
// Every target returned draws: the selection runs through drawableCoords,
// which is locatorFrame's own gate. That is what lets a caller decide whether
// to open a section — a heading, a rule, the word "Where" — on the length of
// this list, instead of on a count that the maps underneath might not honour.
// The cap applies after the gate, so an undrawable first entry does not
// consume one of the two maps an event gets.
//
// One map per *place*, not per line. addressLines dedupes by label, which is
// the right question for a list of addresses and the wrong one for a list of
// maps: two entries reading "Fylkingen, Hall A" and "Fylkingen, Hall B", or a
// venue and its parking, are two labels at one coordinate — and two maps
// drawn from one coordinate are the same picture twice, for twice the tiles.
//
// Measured, not gridded, for the reason links.ts gives where it defines the
// tolerance this borrows: /map's pinKey rounds onto a fixed lattice, which is
// right for grouping markers and wrong for asking whether two coordinates
// agree. Two spellings of one venue 2 m apart that straddle a cell boundary
// land in different cells — so the record would draw the same map twice —
// while two real addresses 11 m apart inside one cell would collapse into
// one. Distance answers both correctly, and with the cap at two there are at
// most two comparisons per line.
//
// The first line at a place keeps it, which is record order.
export function locatorTargets(
  lines: AddressLine[],
  cap: number = MAX_LOCATOR_MAPS,
): LocatorTarget[] {
  const targets: LocatorTarget[] = []
  for (const { map } of lines) {
    if (targets.length >= cap) break
    if (!map || map.lat === undefined || map.lng === undefined) continue
    const { lat, lng } = map
    if (!drawableCoords(lat, lng)) continue
    const seen = targets.some(
      (t) => haversineKm(t.lat, t.lng, lat, lng) <= SPOT_TOLERANCE_KM,
    )
    if (seen) continue
    targets.push({ label: map.label, lat, lng })
  }
  return targets
}

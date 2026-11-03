import { describe, expect, it } from 'vitest'
import {
  LOCATOR_HEIGHT,
  LOCATOR_WIDTH,
  LOCATOR_ZOOM,
  MAX_LOCATOR_MAPS,
  TILE_SIZE,
  locatorFrame,
  locatorTargets,
  tileUrl,
} from './locator'
import { MAX_TILE_ZOOM } from './style'
import type { AddressLine } from './links'

// VEN-1012. The event page's locator map is a grid of raster tiles, not a
// maplibre instance, so the projection from one coordinate to that grid is
// this module's own arithmetic and every claim below is about getting it
// right. The fixtures are Web Mercator values computed from the OSM slippy
// map formula independently of the implementation — a test that re-derives
// them with the same code it is checking proves nothing.

// Larry's Corner, Stockholm, as the mirror PDS publishes it. At zoom 15 its
// world pixel is (4615302.4452107, 2467901.2983567), which is 134.445 px into
// tile x=18028 and 61.298 px into tile y=9640.
const LARRYS = { lat: 59.3094253, lng: 18.0672932 }
const LARRYS_WORLD = { x: 4615302.4452107, y: 2467901.2983567 }

function frame(lat: number, lng: number) {
  const f = locatorFrame(lat, lng)
  if (!f) throw new Error('expected a frame')
  return f
}

describe('locatorFrame', () => {
  it('covers the frame with tiles, leaving no gap and no overlap', () => {
    const f = frame(LARRYS.lat, LARRYS.lng)
    expect(f.width).toBe(LOCATOR_WIDTH)
    expect(f.height).toBe(LOCATOR_HEIGHT)
    // Every tile is on the same lattice: one offset modulo the tile size,
    // shared by all of them. That is what makes the grid seamless — tiles
    // positioned independently would leave sub-pixel cracks the themed
    // background shows through as lines.
    const xs = [...new Set(f.tiles.map((t) => t.left))].sort((a, b) => a - b)
    const ys = [...new Set(f.tiles.map((t) => t.top))].sort((a, b) => a - b)
    for (const axis of [xs, ys]) {
      for (let i = 1; i < axis.length; i++) {
        expect(axis[i] - axis[i - 1]).toBe(TILE_SIZE)
      }
    }
    // And the lattice reaches past both edges of the frame.
    expect(xs[0]).toBeLessThanOrEqual(0)
    expect(xs[xs.length - 1] + TILE_SIZE).toBeGreaterThanOrEqual(LOCATOR_WIDTH)
    expect(ys[0]).toBeLessThanOrEqual(0)
    expect(ys[ys.length - 1] + TILE_SIZE).toBeGreaterThanOrEqual(LOCATOR_HEIGHT)
    // The product of the two axes, so the grid is complete rather than
    // ragged.
    expect(f.tiles.length).toBe(xs.length * ys.length)
  })

  it('positions tiles at whole pixels, so the raster is not resampled', () => {
    // A tile drawn at a fractional offset is filtered rather than blitted:
    // the labels go soft and the seams shimmer. Rounding the frame's origin
    // once keeps every tile offset integral, and the pin carries the
    // half-pixel the rounding owes the coordinate (see below).
    //
    // Integral *within the frame*, which is all this module controls — the
    // component centres the frame in a container whose width it cannot know
    // here, and an odd one puts the whole grid on a half pixel anyway. See
    // the note at the origin rounding.
    for (const { left, top } of frame(LARRYS.lat, LARRYS.lng).tiles) {
      expect(Number.isInteger(left)).toBe(true)
      expect(Number.isInteger(top)).toBe(true)
    }
  })

  it('places the pin on the coordinate, within the rounding it allows', () => {
    const f = frame(LARRYS.lat, LARRYS.lng)
    // The frame is centred on the coordinate, so the pin is at its middle —
    // but only to within the half pixel the origin rounding above spends.
    // At zoom 15 and this latitude a pixel is ~2.4 m, so this is ~1.2 m.
    expect(f.pin.left).toBeCloseTo(LOCATOR_WIDTH / 2, 0)
    expect(f.pin.top).toBeCloseTo(LOCATOR_HEIGHT / 2, 0)
    expect(Math.abs(f.pin.left - LOCATOR_WIDTH / 2)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(f.pin.top - LOCATOR_HEIGHT / 2)).toBeLessThanOrEqual(0.5)
    // And short enough to put in a style attribute: the raw float is
    // seventeen digits of document for a hundredth of a pixel.
    for (const offset of [f.pin.left, f.pin.top]) {
      expect(String(offset).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(2)
    }
  })

  it('names the tiles the coordinate actually falls in', () => {
    // The whole projection in one assertion, against hand-computed Mercator
    // values. The tile holding the coordinate is the one whose origin is
    // within a tile's width of it, and the offset says where in that tile.
    const f = frame(LARRYS.lat, LARRYS.lng)
    const host = f.tiles.find(
      (t) =>
        t.left <= f.pin.left &&
        f.pin.left < t.left + TILE_SIZE &&
        t.top <= f.pin.top &&
        f.pin.top < t.top + TILE_SIZE,
    )
    expect(host).toBeDefined()
    expect(host?.z).toBe(LOCATOR_ZOOM)
    expect(host?.x).toBe(Math.floor(LARRYS_WORLD.x / TILE_SIZE))
    expect(host?.y).toBe(Math.floor(LARRYS_WORLD.y / TILE_SIZE))
    // 18028, 9640 — restated as literals so a change to the formula has to
    // disagree with a number, not with a rearrangement of itself.
    expect(host?.x).toBe(18028)
    expect(host?.y).toBe(9640)
  })

  it('reads a northern latitude as north', () => {
    // The sign of the Mercator y term is the easiest thing in this file to
    // get backwards, and a map of the wrong hemisphere looks like a map.
    const north = frame(59.3094253, 18.0672932)
    const south = frame(-33.8688, 18.0672932)
    expect(north.tiles[0].top).toBeDefined()
    const yOf = (f: ReturnType<typeof frame>) =>
      Math.min(...f.tiles.map((t) => t.y))
    expect(yOf(north)).toBeLessThan(yOf(south))
  })

  it('wraps tile columns across the antimeridian', () => {
    // A frame centred at 179.999°E spans the date line, so its rightmost
    // column is tile index 2^zoom — one past the last column there is. Asked
    // for by that name the tile service answers 404 and the frame ends in a
    // band of background, in the one place on earth where a map most needs
    // to be continuous.
    const n = 2 ** LOCATOR_ZOOM
    const f = frame(10, 179.999)
    expect(f.tiles.length).toBeGreaterThan(0)
    for (const t of f.tiles) {
      expect(t.x).toBeGreaterThanOrEqual(0)
      expect(t.x).toBeLessThan(n)
    }
    // Wrapped, not clamped: the column after n-1 is column 0, and both are
    // present and distinct.
    expect(f.tiles.some((t) => t.x === n - 1)).toBe(true)
    expect(f.tiles.some((t) => t.x === 0)).toBe(true)
    // Distinct keys, because the two sides of the seam are different
    // positions holding (at low zoom) possibly the same tile index.
    expect(new Set(f.tiles.map((t) => t.key)).size).toBe(f.tiles.length)
  })

  it('omits rows above and below the world instead of requesting them', () => {
    // Mercator's y is only defined inside ±85.05°, and the frame around a
    // coordinate at the top of that range reaches past row 0. A negative row
    // index is not a tile; requesting it is a 404 per tile and a console full
    // of them.
    const n = 2 ** LOCATOR_ZOOM
    for (const lat of [85.05, -85.05]) {
      const f = frame(lat, 0)
      expect(f.tiles.length).toBeGreaterThan(0)
      for (const t of f.tiles) {
        expect(t.y).toBeGreaterThanOrEqual(0)
        expect(t.y).toBeLessThan(n)
      }
    }
  })

  it('still frames a coordinate at the pole, clamped to the projection', () => {
    // ±90° makes tan(φ) infinite. Clamped rather than refused: the
    // coordinate is a real one and the map is simply as far north as a
    // Mercator map goes.
    const f = locatorFrame(90, 18)
    expect(f).not.toBeNull()
    for (const t of f?.tiles ?? []) expect(Number.isFinite(t.top)).toBe(true)
    expect(Number.isFinite(f?.pin.top)).toBe(true)
  })

  it('refuses a coordinate no map should be drawn for', () => {
    // The same gate the rest of the app applies, for the same reasons: 0,0
    // is the missing-coordinate sentinel in this corpus (a map of the
    // Atlantic is a confident wrong answer), out-of-range values are
    // malformed records, and NaN survives every bounds comparison because
    // all of them are false.
    expect(locatorFrame(0, 0)).toBeNull()
    expect(locatorFrame(91, 18)).toBeNull()
    expect(locatorFrame(59, 181)).toBeNull()
    expect(locatorFrame(Number.NaN, 18)).toBeNull()
    expect(locatorFrame(59, Number.NaN)).toBeNull()
    expect(locatorFrame(Number.POSITIVE_INFINITY, 18)).toBeNull()
  })

  it('does not ask for a zoom the tile service does not serve', () => {
    // Past its maximum the service answers nothing at all, where maplibre
    // would have overzoomed the last level it has. A plain <img> has no such
    // fallback, so the cap belongs here.
    const f = locatorFrame(LARRYS.lat, LARRYS.lng, { zoom: MAX_TILE_ZOOM + 4 })
    expect(f?.zoom).toBe(MAX_TILE_ZOOM)
    for (const t of f?.tiles ?? []) expect(t.z).toBe(MAX_TILE_ZOOM)
  })

  it('asks for a whole zoom level the service has', () => {
    // Every tile index is derived from `2 ** zoom`, so a fractional or
    // negative zoom is not a slightly-wrong map — it is fractional tile
    // indices, a 404 for every URL, and an empty box with a tile licence
    // under it. The same failure the coordinate gate exists to prevent.
    for (const zoom of [-1, -0.5, 0.5, 7.9]) {
      const f = locatorFrame(LARRYS.lat, LARRYS.lng, { zoom })
      expect(f).not.toBeNull()
      expect(Number.isInteger(f?.zoom)).toBe(true)
      expect(f?.zoom).toBeGreaterThanOrEqual(0)
      for (const t of f?.tiles ?? []) {
        expect(Number.isInteger(t.x)).toBe(true)
        expect(Number.isInteger(t.y)).toBe(true)
        expect(t.x).toBeGreaterThanOrEqual(0)
        expect(t.y).toBeGreaterThanOrEqual(0)
      }
    }
    expect(locatorFrame(LARRYS.lat, LARRYS.lng, { zoom: -1 })?.zoom).toBe(0)
    expect(locatorFrame(LARRYS.lat, LARRYS.lng, { zoom: 7.9 })?.zoom).toBe(7)
  })

  it('falls back to its own frame for an option no arithmetic can use', () => {
    // NaN survives Math.min, Math.max and Math.trunc alike, so it cannot be
    // clamped — `2 ** NaN` ends in a frame with no tiles and a pin at
    // `left: NaNpx`, and because that frame is non-null every gate
    // downstream reads it as a map and renders an empty bordered box with a
    // tile licence under it.
    for (const options of [
      { zoom: Number.NaN },
      { zoom: Number.POSITIVE_INFINITY },
      { width: Number.NaN },
      { height: Number.NaN },
      { width: 0 },
      { height: -10 },
      // Sub-pixel, not merely non-positive: the tile range runs to
      // `floor((left + width - 1) / 256)`, so a half-pixel frame puts the
      // last column before the first and comes out with no tiles — the same
      // empty-box-with-a-licence as NaN, reached by arithmetic rather than
      // by a sign.
      { width: 0.5 },
      { height: 0.5 },
    ]) {
      const f = locatorFrame(LARRYS.lat, LARRYS.lng, options)
      expect(f).not.toBeNull()
      expect(f?.tiles.length).toBeGreaterThan(0)
      expect(Number.isFinite(f?.pin.left)).toBe(true)
      expect(Number.isFinite(f?.pin.top)).toBe(true)
      expect(f?.width).toBe(LOCATOR_WIDTH)
      expect(f?.height).toBe(LOCATOR_HEIGHT)
    }
    // Infinity falls back rather than clamping to the top level. It would
    // clamp correctly, being comparable — but "not a number this can work
    // with" is one rule, and the caller that passes Infinity for a zoom has
    // a bug the default surfaces no worse than 16 would.
    expect(
      locatorFrame(LARRYS.lat, LARRYS.lng, {
        zoom: Number.POSITIVE_INFINITY,
      })?.zoom,
    ).toBe(LOCATOR_ZOOM)
  })

  it('tiles a frame wider than the whole world without colliding keys', () => {
    // Only reachable at zoom 0–1, where the world is narrower than the
    // frame, so one tile index appears in several columns. They are
    // different positions and need different React keys.
    const f = locatorFrame(0, 1, { zoom: 0 })
    expect(f).not.toBeNull()
    const tiles = f?.tiles ?? []
    expect(new Set(tiles.map((t) => t.key)).size).toBe(tiles.length)
    for (const t of tiles) expect(t.x).toBe(0)
  })
})

describe('tileUrl', () => {
  it('substitutes the placeholders by name, not by position', () => {
    // Esri's REST tile path is {z}/{y}/{x} — row before column, the reverse
    // of the usual XYZ order. Reading the template positionally mirrors every
    // map in the app about the equator, which is exactly the trap VEN-849
    // documented when it first wired this service up.
    expect(tileUrl('https://t/{z}/{y}/{x}', 15, 18028, 9640)).toBe(
      'https://t/15/9640/18028',
    )
    expect(tileUrl('https://t/{z}/{x}/{y}', 15, 18028, 9640)).toBe(
      'https://t/15/18028/9640',
    )
  })

  it('leaves a template it has no value for alone', () => {
    expect(tileUrl('https://t/{z}/{y}/{x}?r={ratio}', 1, 2, 3)).toBe(
      'https://t/1/3/2?r={ratio}',
    )
  })
})

describe('locatorTargets', () => {
  const line = (label: string, lat?: number, lng?: number): AddressLine => ({
    label,
    map: { label, lat, lng },
  })

  it('maps only the lines the record gave a coordinate', () => {
    // addressLines has already decided which lines can honestly claim a
    // coordinate — folding the geo half of a record into its address line,
    // and refusing to when which line it belongs to is ambiguous. A line
    // without one is a text search, and a text search cannot be drawn.
    const targets = locatorTargets([
      line('21A Brunnsgatan, Stockholm'),
      line("Larry's Corner, 35 Grindsgatan", 59.3094253, 18.0672932),
    ])
    expect(targets).toEqual([
      {
        label: "Larry's Corner, 35 Grindsgatan",
        lat: 59.3094253,
        lng: 18.0672932,
      },
    ])
  })

  it('ignores a line that is not an address at all', () => {
    // A virtual event's `#uri` entry arrives as a bare name with map: null.
    expect(locatorTargets([{ label: 'Jitsi', map: null }])).toEqual([])
  })

  it('keeps record order and caps how many maps one event draws', () => {
    // `locations[]` comes off a record published by any repo on the network
    // and is capped nowhere. Each map is its own grid of tile requests, so
    // the page bounds them — the addresses themselves are all still listed
    // and linked above, so nothing is withheld from the viewer.
    const many = Array.from({ length: MAX_LOCATOR_MAPS + 3 }, (_, i) =>
      line(`venue ${i}`, 1 + i, 2 + i),
    )
    const targets = locatorTargets(many)
    expect(targets.length).toBe(MAX_LOCATOR_MAPS)
    expect(targets.map((t) => t.label)).toEqual(
      many.slice(0, MAX_LOCATOR_MAPS).map((l) => l.label),
    )
  })

  it('returns only targets that will actually draw', () => {
    // The invariant the route's section gate rests on: it opens a `Where`
    // heading and a rule on this list's length, so a target here that
    // locatorFrame then refuses would leave that chrome standing over
    // nothing. One gate, used by both.
    const targets = locatorTargets(
      [
        line('sentinel', 0, 0),
        line('out of range', 91, 18),
        line('nan', Number.NaN, 18),
        line('real', 59.3094253, 18.0672932),
      ],
      10,
    )
    expect(targets.map((t) => t.label)).toEqual(['real'])
    for (const t of targets) expect(locatorFrame(t.lat, t.lng)).not.toBeNull()
  })

  it('draws one map per place, not one per line', () => {
    // addressLines dedupes by label, which is right for a list of addresses
    // and wrong for a list of maps: "Hall A" and "Hall B" at one venue, or a
    // venue and its parking, are two labels at one coordinate — and two maps
    // of one coordinate are the same picture twice for twice the tiles.
    // Measured against SPOT_TOLERANCE_KM, the distance links.ts already
    // calls one place, and the first line at a place keeps it.
    //
    // Above the cap on purpose: at the default of 2 the loop breaks before
    // the pair that distinguishes a measurement from a grid is ever
    // compared, and the test passes just as happily against a `toFixed(4)`
    // key — which is the implementation this commit replaced.
    const targets = locatorTargets(
      [
        line("Larry's Corner — Hall A", 59.3094253, 18.0672932),
        line("Larry's Corner — Hall B", 59.3094253, 18.0672932),
        // ~2 m apart, and straddling a 4-dp cell boundary: a second
        // geocoder's spelling of one venue, which a fixed lattice reads as
        // two places. This pair is the whole point of measuring.
        line('Fylkingen', 59.31574, 18.0672932),
        line('Fylkingen (second spelling)', 59.31576, 18.0672932),
      ],
      10,
    )
    expect(targets.map((t) => t.label)).toEqual([
      "Larry's Corner — Hall A",
      'Fylkingen',
    ])
  })

  it('keeps two addresses a lattice would have merged', () => {
    // The other direction, and the other half of why links.ts refuses to
    // grid this. These two sit at opposite corners of one 4-dp cell — the
    // same key, `59.3094,18.0672` — and 12.2 m apart, which is further than
    // the tolerance calls one place. A grid key drops one of the two maps
    // the record earned; the distance keeps both.
    const near = { lat: 59.309351, lng: 18.067151 }
    const far = { lat: 59.309449, lng: 18.067249 }
    expect(near.lat.toFixed(4)).toBe(far.lat.toFixed(4))
    expect(near.lng.toFixed(4)).toBe(far.lng.toFixed(4))
    const targets = locatorTargets(
      [line('one', near.lat, near.lng), line('two', far.lat, far.lng)],
      10,
    )
    expect(targets.map((t) => t.label)).toEqual(['one', 'two'])
  })

  it('still draws two genuinely different places', () => {
    const targets = locatorTargets([
      line("Larry's Corner", 59.3094253, 18.0672932),
      line('Fylkingen', 59.3157, 18.0598),
    ])
    expect(targets.map((t) => t.label)).toEqual(["Larry's Corner", 'Fylkingen'])
  })

  it('spends the cap on drawable places, not on refused ones', () => {
    // The gate runs before the cap, so a record leading with the 0,0
    // sentinel does not cost the event one of its two maps.
    const targets = locatorTargets([
      line('sentinel', 0, 0),
      line('first real', 59.3094253, 18.0672932),
      line('second real', 59.3157, 18.0598),
    ])
    expect(targets.map((t) => t.label)).toEqual(['first real', 'second real'])
  })

  it('treats a half-coordinate as none', () => {
    // MapTarget's lat and lng are independently optional, so the type admits
    // a pair with one half missing even though addressLines never builds one.
    expect(locatorTargets([line('half', 59.3, undefined)])).toEqual([])
    expect(locatorTargets([line('half', undefined, 18.06)])).toEqual([])
  })
})

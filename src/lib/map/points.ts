import { haversineKm, locationCoords, usableCoords } from '#/lib/events/filter'
import { locationLabel } from '#/lib/display'
import type { Translator } from '#/lib/i18n/translate'
import type { EventLocation, LeanEvent } from '#/lib/events/types'

// Projection from stored events to map geometry. Pure and client-safe: the
// server fn calls it to build a payload, the tests call it directly, and the
// map component only ever sees the result.

// Coordinates are grouped to 4 decimal places, about 10 m. A venue's records
// repeat its coordinate, but not always from the same geocoder — c-base in
// Berlin publishes two spellings metres apart — and two pins that close are
// one indistinguishable blob on screen, with the lower one unclickable. Two
// genuinely different venues within 10 m of each other are not a real case.
// This is a fixed grid, so a pair straddling a cell boundary still splits;
// the backstop for that is the same as for any dense area, which is zooming
// in until the markers separate.
const PIN_PRECISION = 4

// One plottable event — the feed fields a map card shows, plus coordinates.
// Deliberately not a whole VenueEvent: full records (descriptions, media,
// artists) would dwarf the rest of the page.
export type MapEventPoint = {
  uri: string
  did: string
  rkey: string
  name: string
  startsAt?: string
  endsAt?: string
  venue: string | null
  tags: string[]
  lat: number
  lng: number
}

// Every event at one coordinate. Rendered as a single marker carrying the
// event count, because a busy venue would otherwise stack unclickable pins.
export type MapPin = {
  key: string
  lat: number
  lng: number
  events: MapEventPoint[]
}

// Which events the map is showing:
//  - `followed`: events from venues the viewer follows.
//  - `all`: every event matching the viewer's filters.
//  - `needs-location`: nothing yet. The viewer has no followed events to show
//    and no filter applied, so the page asks where they are.
export type MapScope = 'followed' | 'all' | 'needs-location'

// The pins and counts. The counts are deliberately separate: a map with 40
// pins out of 900 matching events is doing its job, because most records carry
// no coordinates.
export type MapEventsData = {
  pins: MapPin[]
  // Size of the whole index, as the feed reports it.
  total: number
  // Events matching the active filters, coordinates or not.
  matched: number
  // How many of those could be plotted at all.
  plottable: number
  // How many are on the map.
  plotted: number
  // Options for the shared filter bar's mode picker, as the feed computes
  // them, so the bar behaves identically on both routes.
  modes: string[]
}

// `scope` sits outside MapEventsData because the data is what the public Redis
// entry holds, and the scope depends on who is asking.
export type MapEventsPayload = MapEventsData & { scope: MapScope }

export type MapBounds = {
  west: number
  south: number
  east: number
  north: number
}

export function pinKey(lat: number, lng: number): string {
  return `${lat.toFixed(PIN_PRECISION)},${lng.toFixed(PIN_PRECISION)}`
}

// A point the geo filter is centred on, when one is active. Passing it in
// decides which of an event's coordinates to plot.
export type NearPoint = { lat: number; lng: number }

// The coordinate a map can actually render. Stricter than the geo filter's
// parse on purpose: maplibre throws on a latitude outside ±90, so a single
// malformed record would take the whole map down instead of going missing
// from it. 0,0 is excluded as the missing-coordinate sentinel it is in
// practice — plotting it drags the viewport into the Atlantic.
//
// With `near` given, the closest usable coordinate wins rather than the
// first. The geo filter admits an event when *any* of its locations is in
// range, so a record carrying two geo-tagged entries would otherwise be
// pinned at the one the search never matched — hundreds of km outside the
// circle the viewer drew, dragging fitBounds out with it.
function plottableCoords(
  event: LeanEvent,
  near?: NearPoint,
): { location: EventLocation; lat: number; lng: number } | null {
  let best: { location: EventLocation; lat: number; lng: number } | null = null
  let bestKm = Infinity
  for (const location of event.locations) {
    const coords = locationCoords(location)
    if (!coords) continue
    if (!usableCoords(coords.lat, coords.lng)) continue
    if (!near) return { location, ...coords }
    const km = haversineKm(near.lat, near.lng, coords.lat, coords.lng)
    if (km < bestKm) {
      best = { location, ...coords }
      bestKm = km
    }
  }
  return best
}

// What the pin is called. It has to describe the location the pin is standing
// on, not just the event's first named one: with two venues on one record and
// a geo filter choosing the second, the event-wide label would caption a
// Berlin pin "Fylkingen, Stockholm" — in the card heading and the marker's
// accessible name alike. Coordinates frequently live in an entry of their own
// with no name on it, so an unnamed match falls back to the event's label.
function venueLabel(event: LeanEvent, location: EventLocation): string | null {
  return locationLabel([location]) ?? locationLabel(event.locations)
}

// Whether an event can appear on the map at all. The JS statement of the rule
// plottableSql counts in pgLoadMapEvents; transfer.test.ts holds them in parity.
export function isPlottable(event: LeanEvent): boolean {
  return plottableCoords(event) !== null
}

// Events in, map points out, in the order given. Coordless events are skipped.
export function toMapPoints(
  events: LeanEvent[],
  near?: NearPoint,
): MapEventPoint[] {
  const points: MapEventPoint[] = []
  for (const event of events) {
    const coords = plottableCoords(event, near)
    if (!coords) continue
    points.push({
      uri: event.uri,
      did: event.did,
      rkey: event.rkey,
      name: event.name,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      venue: venueLabel(event, coords.location),
      tags: event.tags,
      lat: coords.lat,
      lng: coords.lng,
    })
  }
  return points
}

// Group points onto shared coordinates. Pin order follows the first
// appearance of each coordinate, so the incoming feed order (soonest first)
// carries through to the pins.
export function toMapPins(points: MapEventPoint[]): MapPin[] {
  const pins = new Map<string, MapPin>()
  for (const point of points) {
    const key = pinKey(point.lat, point.lng)
    const pin = pins.get(key)
    if (pin) {
      pin.events.push(point)
      continue
    }
    // The first event at a coordinate fixes the pin's position, so the
    // marker can't drift as later events with noisier coordinates join it.
    pins.set(key, { key, lat: point.lat, lng: point.lng, events: [point] })
  }
  return [...pins.values()]
}

// Assemble the map response. The store counts `summary.plottable` over the
// whole match set (see pgLoadMapEvents).
//
// `near` is the active geo filter's centre, if any; it decides which of an
// event's coordinates gets plotted (see plottableCoords).
//
// `summary.modes` is the store's index-wide mode set (see loadModes) rather
// than derived from the matching events: options derived from the matches
// would collapse to the single mode already selected, leaving no way
// to switch to another one without clearing the filter first. The feed reads
// its modes from the same set, which is what keeps the shared filter bar
// behaving identically on both routes.
export function toMapEventsPayload(
  events: LeanEvent[],
  summary: Pick<MapEventsData, 'total' | 'matched' | 'plottable' | 'modes'>,
  near?: NearPoint,
): MapEventsData {
  const points = toMapPoints(events, near)
  return { ...summary, pins: toMapPins(points), plotted: points.length }
}

// What the camera should be fitted for right now, or null to hold still. While
// a new filter's read is in flight the map still holds the previous filter's
// pins, and fitting those would record the new filter as already framed, so
// its real pins would never be fitted when they land.
export function cameraFitKey(
  fitToken: string,
  bounds: MapBounds | null,
  pinsStale: boolean,
): string | null {
  if (pinsStale) return null
  return bounds ? fitToken : 'empty'
}

// A marker's accessible name. Markers are real buttons, and "1" or "4" is
// not a usable label for a screen reader, so the pin says what is there.
//
// Takes the translator (VEN-1096) rather than reaching for one: this is called
// from an effect in event-map.tsx that writes `aria-label` onto maplibre's own
// DOM, outside React's tree entirely, so there is no render to read a context
// from — the component passes the `t` it already holds.
//
// The one-event-with-a-venue case stays a template here: "name, venue" is
// punctuation between two record values, with no word of ours in it to
// translate.
export function pinLabel(t: Translator, pin: MapPin): string {
  const [first] = pin.events
  if (pin.events.length === 1) {
    return first.venue ? `${first.name}, ${first.venue}` : first.name
  }
  return t('map.pinAtLocation', {
    count: pin.events.length,
    where: first.venue ?? t('map.thisLocation'),
  })
}

// The box that frames every pin, for the initial camera fit. A single pin
// yields a zero-area box — the caller pairs fitBounds with a maxZoom so that
// still lands at a sensible scale. No antimeridian handling: a set spanning
// it frames the long way round rather than guessing which side matters.
export function pinsBounds(pins: MapPin[]): MapBounds | null {
  if (!pins.length) return null
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const pin of pins) {
    if (pin.lng < west) west = pin.lng
    if (pin.lng > east) east = pin.lng
    if (pin.lat < south) south = pin.lat
    if (pin.lat > north) north = pin.lat
  }
  return { west, south, east, north }
}

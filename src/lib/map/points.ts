import { haversineKm, locationCoords, usableCoords } from '#/lib/events/filter'
import { locationLabel } from '#/lib/display'
import type { Translator } from '#/lib/i18n/translate'
import type { EventLocation, LeanEvent } from '#/lib/events/types'

// Projection from stored events to map geometry. Pure and client-safe.

// Coordinates are grouped to 4 decimal places, about 10 m: a venue's records
// repeat its coordinate but not always from the same geocoder, and two pins
// that close are one indistinguishable blob with the lower one unclickable. A
// fixed grid, so a pair straddling a cell boundary still splits.
const PIN_PRECISION = 4

// One plottable event — the feed fields a map card shows, plus coordinates.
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

// Every event at one coordinate. Rendered as a single marker carrying the event
// count, because a busy venue would otherwise stack unclickable pins.
export type MapPin = {
  key: string
  lat: number
  lng: number
  events: MapEventPoint[]
}

// Which events the map is showing: the viewer's `followed` venues, `all` events
// matching their filters, or `needs-location` — nothing yet, because they have
// neither followed events nor a filter, so the page asks where they are.
export type MapScope = 'followed' | 'all' | 'needs-location'

// The counts are deliberately separate: a map with 40 pins out of 900 matching
// events is doing its job, because most records carry no coordinates.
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
  // Options for the shared filter bar's mode picker, as the feed computes them,
  // so the bar behaves identically on both routes.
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

// Stricter than the geo filter's parse on purpose: maplibre throws on a
// latitude outside ±90, so a single malformed record would take the whole map
// down. 0,0 is excluded as the missing-coordinate sentinel it is in practice.
// With `near` given, the closest usable coordinate wins rather than the first:
// the geo filter admits an event when *any* of its locations is in range, so a
// record with two geo-tagged entries would otherwise be pinned at the one the
// search never matched, dragging fitBounds out with it.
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

// It has to describe the location the pin is standing on, not the event's first
// named one: with a geo filter choosing the second of two venues, the
// event-wide label would caption a Berlin pin "Fylkingen, Stockholm".
// Coordinates often live in an entry of their own, so an unnamed match falls
// back to the event's label.
function venueLabel(event: LeanEvent, location: EventLocation): string | null {
  return locationLabel([location]) ?? locationLabel(event.locations)
}

// Whether an event can appear on the map at all: the JS statement of the rule
// plottableSql counts in pgLoadMapEvents, held in parity by transfer.test.ts.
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

// Pin order follows the first appearance of each coordinate, so the incoming
// feed order carries through to the pins.
export function toMapPins(points: MapEventPoint[]): MapPin[] {
  const pins = new Map<string, MapPin>()
  for (const point of points) {
    const key = pinKey(point.lat, point.lng)
    const pin = pins.get(key)
    if (pin) {
      pin.events.push(point)
      continue
    }
    // The first event at a coordinate fixes the pin's position, so the marker
    // can't drift as later events with noisier coordinates join it.
    pins.set(key, { key, lat: point.lat, lng: point.lng, events: [point] })
  }
  return [...pins.values()]
}

// The store counts `summary.plottable` over the whole match set. `near` is the
// active geo filter's centre, if any; it decides which of an event's
// coordinates gets plotted. `summary.modes` is the store's index-wide mode set
// rather than derived from the matching events, which would collapse to the
// single mode already selected and leave no way to switch without clearing the
// filter first.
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
// pins, and fitting those would record the new filter as already framed.
export function cameraFitKey(
  fitToken: string,
  bounds: MapBounds | null,
  pinsStale: boolean,
): string | null {
  if (pinsStale) return null
  return bounds ? fitToken : 'empty'
}

// A marker's accessible name. Markers are real buttons, and "1" or "4" is not a
// usable label for a screen reader. Takes the translator rather than reaching
// for one: this runs in an effect that writes `aria-label` onto maplibre's own
// DOM, outside React's tree. The one-event-with-a-venue case stays a template:
// "name, venue" is punctuation between two record values, with no word of ours
// in it.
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
// yields a zero-area box, so the caller pairs fitBounds with a maxZoom. No
// antimeridian handling: a set spanning it frames the long way round.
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

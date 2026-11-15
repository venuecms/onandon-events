import { haversineKm, locationCoords, usableCoords } from '../events/filter.ts'
import { locationLabel } from '../events/text.ts'
import type {
  MapEventPoint,
  MapEventsData,
  MapPin,
  NearPoint,
} from '@atoll/contracts'
import type { EventLocation, LeanEvent } from '../events/types.ts'

// Projection from stored events to map geometry. Pure and client-safe.

// Coordinates are grouped to 4 decimal places, about 10 m: a venue's records
// repeat its coordinate but not always from the same geocoder, and two pins
// that close are one indistinguishable blob with the lower one unclickable. A
// fixed grid, so a pair straddling a cell boundary still splits.
const PIN_PRECISION = 4

// The map's geometry vocabulary, as @atoll/contracts describes it on the wire
// — including why the counts are separate and why `scope` sits outside the
// cached half. This module is the projection onto it.
export type {
  MapBounds,
  MapEventPoint,
  MapEventsData,
  MapEventsPayload,
  MapPin,
  MapScope,
  NearPoint,
} from '@atoll/contracts'

export function pinKey(lat: number, lng: number): string {
  return `${lat.toFixed(PIN_PRECISION)},${lng.toFixed(PIN_PRECISION)}`
}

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

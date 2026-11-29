import { haversineKm, locationCoords, usableCoords } from '../events/filter.ts'
import { locationLabel } from '../events/location.ts'
import type {
  EventLocation,
  LeanEvent,
  MapEventPoint,
  MapEventsData,
  MapPin,
  NearPoint,
} from '@onandon/events-contracts'

// ~10 m: closer pins are one blob with the lower one unclickable. A fixed
// grid, so a pair straddling a cell boundary still splits.
const PIN_PRECISION = 4

export function pinKey(lat: number, lng: number): string {
  return `${lat.toFixed(PIN_PRECISION)},${lng.toFixed(PIN_PRECISION)}`
}

// Stricter than the geo filter: maplibre throws on a latitude outside ±90, and
// 0,0 is the missing-coordinate sentinel. With `near`, the closest location wins,
// since the filter admitted the event on whichever location was in range.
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

// Labels the location the pin stands on, not the event's first named one.
function venueLabel(event: LeanEvent, location: EventLocation): string | null {
  return locationLabel([location]) ?? locationLabel(event.locations)
}

// Must match plottableSql in pgLoadMapEvents (parity held by transfer.test.ts).
export function isPlottable(event: LeanEvent): boolean {
  return plottableCoords(event) !== null
}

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

export function toMapPins(points: MapEventPoint[]): MapPin[] {
  const pins = new Map<string, MapPin>()
  for (const point of points) {
    const key = pinKey(point.lat, point.lng)
    const pin = pins.get(key)
    if (pin) {
      pin.events.push(point)
      continue
    }
    // The first event fixes the position, so later noisier coordinates can't drift it.
    pins.set(key, { key, lat: point.lat, lng: point.lng, events: [point] })
  }
  return [...pins.values()]
}

// `summary.modes` is index-wide, not derived from the matches, which would
// collapse to the selected mode and leave no way to switch.
export function toMapEventsPayload(
  events: LeanEvent[],
  summary: Pick<MapEventsData, 'total' | 'matched' | 'plottable' | 'modes'>,
  near?: NearPoint,
): MapEventsData {
  const points = toMapPoints(events, near)
  return { ...summary, pins: toMapPins(points), plotted: points.length }
}

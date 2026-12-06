import type { Translator } from '#/lib/i18n/translate'
import type { EventFilters, MapBounds, MapPin } from '@onandon/events-contracts'

export * from '@onandon/events-core/map/points'

export type {
  MapBounds,
  MapEventPoint,
  MapEventsData,
  MapEventsPayload,
  MapPin,
  MapScope,
  NearPoint,
} from '@onandon/events-contracts'

// The identity of a read, scope included: a map still framing the viewer's
// follows would leave most of the public pins off screen.
export function mapFitToken(
  scopeDid: string | null,
  filters: EventFilters,
): string {
  return JSON.stringify([scopeDid, filters])
}

// Null while the pins are stale: fitting the previous filter's pins would
// record the new filter as already framed.
export function cameraFitKey(
  fitToken: string,
  bounds: MapBounds | null,
  pinsStale: boolean,
): string | null {
  if (pinsStale) return null
  return bounds ? fitToken : 'empty'
}

// Takes the translator because it runs in an effect writing onto maplibre's DOM,
// outside React's tree.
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

// A single pin yields a zero-area box, so the caller pairs fitBounds with a
// maxZoom. No antimeridian handling.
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

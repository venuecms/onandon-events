// The projection from stored events onto map geometry lives in packages/core,
// re-exported from its old path because the map components read it too. What
// stays here is the camera and the marker's label, which belong to maplibre.

import type { Translator } from '#/lib/i18n/translate'
import type { MapBounds, MapPin } from '@atoll/contracts'

export * from '@atoll/core/map/points'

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

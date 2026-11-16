import { describe, expect, it } from 'vitest'
import { DEFAULT_CITIES } from './cities'
import { geoFilterPatch } from './filter'
import {
  locationSelectionOfRegion,
  parseLocationSelection,
  storedLocationPatch,
} from './location-selection'

// What CityFilter.pickCity does with an option, end to end: the geo params go
// into the URL and the same pick is persisted for the next visit. The parse
// gate drops a selection whose coordinates or label don't round-trip, and it
// drops it *silently* — so a sloppy curated entry would filter the feed once
// and then be forgotten. Every default city has to clear that gate.
describe('picking a default city', () => {
  for (const city of DEFAULT_CITIES) {
    it(`keeps ${city.value} through the URL and the stored selection`, () => {
      const patch = geoFilterPatch(city.lat, city.lng, city.value)
      expect(patch).toEqual({
        lat: city.lat,
        lng: city.lng,
        city: city.value,
      })

      const stored = parseLocationSelection(
        locationSelectionOfRegion({
          lat: patch.lat,
          lng: patch.lng,
          city: patch.city,
        }),
      )
      expect(stored).toEqual({
        kind: 'city',
        lat: city.lat,
        lng: city.lng,
        city: city.value,
      })

      // And restores to the params it was picked with, so the control shows
      // the same city it showed when it was chosen.
      expect(storedLocationPatch(stored)).toEqual({
        ...patch,
        radius: undefined,
      })
    })
  }
})

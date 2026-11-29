import { describe, expect, it } from 'vitest'
import { DEFAULT_CITIES } from './cities'
import { geoFilterPatch } from './filter'
import {
  locationSelectionOfRegion,
  parseLocationSelection,
  storedLocationPatch,
} from './location-selection'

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

      expect(storedLocationPatch(stored)).toEqual({
        ...patch,
        radius: undefined,
      })
    })
  }
})

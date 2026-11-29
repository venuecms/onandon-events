import { describe, expect, it } from 'vitest'
import { followSuggestionsQuery } from './queries'

const STOCKHOLM = { lat: 59.3293, lng: 18.0686 }

describe('followSuggestionsQuery', () => {
  // Coordinates and nothing else. The ranked rail is the same for every
  // viewer, so one entry per region serves all of them — who it is filtered
  // for is subtracted where it is drawn.
  it('is keyed by the region alone', () => {
    const key = (region: typeof STOCKHOLM | null) =>
      followSuggestionsQuery(region).queryKey
    expect(key(STOCKHOLM)).not.toEqual(key(null))
    expect(key(STOCKHOLM)).toEqual(key({ ...STOCKHOLM }))
  })

  it('does not split the entry over a region label', () => {
    expect(
      followSuggestionsQuery({ ...STOCKHOLM, city: 'Stockholm' }).queryKey,
    ).toEqual(followSuggestionsQuery(STOCKHOLM).queryKey)
  })
})

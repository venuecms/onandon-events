import { describe, expect, it } from 'vitest'
import { followSuggestionsQuery } from './queries'

const STOCKHOLM = { lat: 59.3293, lng: 18.0686 }

describe('followSuggestionsQuery', () => {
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

import { describe, expect, it } from 'vitest'
import { followSuggestionsQuery } from './queries'

const VIEWER = 'did:plc:viewer'
const STOCKHOLM = { lat: 59.3293, lng: 18.0686 }

describe('followSuggestionsQuery', () => {
  it('is keyed by viewer and coordinates', () => {
    const key = (did: string | null, region: typeof STOCKHOLM | null) =>
      followSuggestionsQuery(did, region).queryKey
    expect(key(VIEWER, STOCKHOLM)).not.toEqual(key(VIEWER, null))
    expect(key(VIEWER, STOCKHOLM)).not.toEqual(key(null, STOCKHOLM))
  })

  it('does not split the entry over a region label', () => {
    expect(
      followSuggestionsQuery(VIEWER, { ...STOCKHOLM, city: 'Stockholm' })
        .queryKey,
    ).toEqual(followSuggestionsQuery(VIEWER, STOCKHOLM).queryKey)
  })
})

import { describe, expect, it } from 'vitest'
import { toClaimInput, toVenueRef } from './functions'

describe('toVenueRef', () => {
  it('passes through and trims a did', () => {
    expect(toVenueRef({ did: ' did:plc:venue ' })).toEqual({
      did: 'did:plc:venue',
    })
  })

  it('rejects non-DID strings and non-object input', () => {
    expect(() => toVenueRef({ did: 'not-a-did' })).toThrow(
      'a venue DID is required',
    )
    expect(() => toVenueRef({ did: '  ' })).toThrow()
    expect(() => toVenueRef({})).toThrow()
    expect(() => toVenueRef(null)).toThrow('invalid venue ref')
  })

  it('rejects DIDs that would smuggle separators into urls or store keys', () => {
    expect(() => toVenueRef({ did: 'did:' })).toThrow()
    expect(() => toVenueRef({ did: 'did:plc:abc/def' })).toThrow()
    expect(() => toVenueRef({ did: 'did:plc:abc%2Fdef' })).toThrow()
  })
})

describe('toClaimInput', () => {
  it('passes through a valid claim with trimmed presence fields', () => {
    expect(
      toClaimInput({
        did: 'did:plc:venue',
        name: ' OHM ',
        description: 'Berlin',
        url: 'https://ohm.berlin',
      }),
    ).toEqual({
      did: 'did:plc:venue',
      presence: {
        name: 'OHM',
        description: 'Berlin',
        url: 'https://ohm.berlin',
      },
    })
  })

  it('treats blank fields as unset but refuses an all-blank claim', () => {
    expect(
      toClaimInput({ did: 'did:plc:venue', name: '  ', url: 'https://x.y' }),
    ).toEqual({
      did: 'did:plc:venue',
      presence: { url: 'https://x.y' },
    })
    // An all-blank presence would round-trip to null and un-claim the page.
    expect(() => toClaimInput({ did: 'did:plc:venue', name: '  ' })).toThrow(
      'add a name, about, or link',
    )
    expect(() => toClaimInput({ did: 'did:plc:venue' })).toThrow(
      'add a name, about, or link',
    )
  })

  it('rejects non-string fields, oversized fields, and non-http links', () => {
    expect(() => toClaimInput({ did: 'did:plc:venue', name: 42 })).toThrow(
      'name must be a string',
    )
    expect(() =>
      toClaimInput({ did: 'did:plc:venue', name: 'x'.repeat(121) }),
    ).toThrow('name is too long')
    expect(() =>
      toClaimInput({ did: 'did:plc:venue', url: 'javascript:alert(1)' }),
    ).toThrow('link must be an http(s) URL')
    expect(() => toClaimInput(null)).toThrow('invalid claim input')
    expect(() => toClaimInput({ name: 'OHM' })).toThrow(
      'a venue DID is required',
    )
  })
})

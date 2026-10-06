import { describe, expect, it } from 'vitest'
import { toClaimInput, toVenueEventsRequest, toVenueRef } from './functions'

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

describe('toVenueEventsRequest', () => {
  it('carries the paging params alongside the venue ref', () => {
    expect(
      toVenueEventsRequest({ did: 'did:plc:venue', cursor: ' c1 ', limit: 12 }),
    ).toEqual({ did: 'did:plc:venue', cursor: 'c1', limit: 12 })
  })

  it('treats absent and blank paging params as unset', () => {
    // A cursor-less request is the first page; an unset limit is the default.
    // Both normalize here so the store never sees an empty-string cursor,
    // which would decode to null anyway but as a *cursor page*, suppressing
    // the first page's summary fields.
    expect(toVenueEventsRequest({ did: 'did:plc:venue' })).toEqual({
      did: 'did:plc:venue',
      cursor: undefined,
      limit: undefined,
    })
    expect(
      toVenueEventsRequest({ did: 'did:plc:venue', cursor: '  ', limit: 'x' }),
    ).toEqual({ did: 'did:plc:venue', cursor: undefined, limit: undefined })
  })

  it('rejects what the venue ref rejects', () => {
    expect(() => toVenueEventsRequest({ did: 'not-a-did' })).toThrow(
      'a venue DID is required',
    )
    expect(() => toVenueEventsRequest(null)).toThrow(
      'invalid venue events request',
    )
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

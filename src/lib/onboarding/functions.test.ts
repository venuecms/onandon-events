import { describe, expect, it } from 'vitest'
import { preserveStoredInterests, toFollowPackInput } from './functions'
import { MAX_PACK_VENUES } from './packs'

describe('toFollowPackInput', () => {
  it('passes through the displayed DIDs, deduped', () => {
    expect(
      toFollowPackInput({ dids: ['did:plc:a', 'did:plc:b', 'did:plc:a'] }),
    ).toEqual({ dids: ['did:plc:a', 'did:plc:b'] })
  })

  it('drops values that are not DIDs — server fns are public endpoints', () => {
    expect(
      toFollowPackInput({ dids: ['did:plc:a', 'https://evil.example', 42] }),
    ).toEqual({ dids: ['did:plc:a'] })
  })

  it('rejects an empty or oversized batch', () => {
    expect(() => toFollowPackInput({ dids: [] })).toThrow('dids are required')
    expect(() => toFollowPackInput({ dids: ['nope'] })).toThrow(
      'dids are required',
    )
    const too = Array.from(
      { length: MAX_PACK_VENUES + 1 },
      (_, i) => `did:plc:v${i}`,
    )
    expect(() => toFollowPackInput({ dids: too })).toThrow('too many venues')
  })

  it('rejects non-object input instead of crashing', () => {
    expect(() => toFollowPackInput(null)).toThrow('invalid pack input')
    expect(() => toFollowPackInput('most-active')).toThrow('invalid pack input')
    expect(() => toFollowPackInput({ dids: 'did:plc:a' })).toThrow(
      'dids are required',
    )
  })
})

describe('preserveStoredInterests', () => {
  const stored = { region: null, interests: ['techno', 'ambient'] }

  it('keeps incoming interests when the device supplied any', async () => {
    const prefs = await preserveStoredInterests(
      { region: null, interests: ['jazz'] },
      () => Promise.resolve(stored),
    )
    expect(prefs.interests).toEqual(['jazz'])
  })

  it('preserves stored interests on an empty submit — the picker is gone, so empty means unknown', async () => {
    const prefs = await preserveStoredInterests(
      { region: { lat: 52.52, lng: 13.41, city: 'Berlin' }, interests: [] },
      () => Promise.resolve(stored),
    )
    expect(prefs.interests).toEqual(['techno', 'ambient'])
    expect(prefs.region?.city).toBe('Berlin')
  })

  it('writes through when nothing is stored either', async () => {
    const prefs = await preserveStoredInterests(
      { region: null, interests: [] },
      () => Promise.resolve(null),
    )
    expect(prefs.interests).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { followPackInputInputSchema } from '@onandon/events-contracts'
import { MAX_PACK_VENUES } from './packs'

// The coercers these cases were written against are schemas in
// @onandon/events-contracts now, parsed by the API exactly as this parses them. They
// stay as a second reading of the rules, independent of that package's own
// equivalence suite — and of what the follow-pack card sends.

const toFollowPackInput = (data: unknown) =>
  followPackInputInputSchema.parse(data)

describe('toFollowPackInput', () => {
  it('passes through the displayed DIDs, deduped', () => {
    expect(
      toFollowPackInput({ dids: ['did:plc:a', 'did:plc:b', 'did:plc:a'] }),
    ).toEqual({ dids: ['did:plc:a', 'did:plc:b'] })
  })

  it('drops values that are not DIDs — the endpoint is public', () => {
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
    // The sentence is zod's now, not ours: the shape rules are stated by the
    // schema rather than by a hand-written guard, and nothing reads the
    // message (see venue-actions.tsx).
    expect(() => toFollowPackInput(null)).toThrow()
    expect(() => toFollowPackInput('most-active')).toThrow()
    expect(() => toFollowPackInput({ dids: 'did:plc:a' })).toThrow(
      'dids are required',
    )
  })
})

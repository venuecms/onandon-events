import { describe, expect, it } from 'vitest'
import { toRsvpInput } from './input'

describe('toRsvpInput', () => {
  it('passes through a valid RSVP', () => {
    expect(
      toRsvpInput({ did: ' did:plc:abc ', rkey: 'xyz', status: 'going' }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', status: 'going' })
  })

  it('treats null and missing status as a clear', () => {
    expect(
      toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz', status: null }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', status: null })
    expect(toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz' })).toEqual({
      did: 'did:plc:abc',
      rkey: 'xyz',
      status: null,
    })
  })

  it('rejects missing identifiers and unknown statuses', () => {
    expect(() => toRsvpInput({ did: '', rkey: 'xyz' })).toThrow()
    expect(() => toRsvpInput({ did: 'did:plc:abc', rkey: '  ' })).toThrow()
    expect(() =>
      toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz', status: 'maybe' }),
    ).toThrow()
    expect(() =>
      toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz', status: 42 }),
    ).toThrow()
  })

  it('threads a known viewer rkey through', () => {
    expect(
      toRsvpInput({
        did: 'did:plc:abc',
        rkey: 'xyz',
        status: 'going',
        knownRkey: 'my-rsvp-1',
      }),
    ).toEqual({
      did: 'did:plc:abc',
      rkey: 'xyz',
      status: 'going',
      knownRkey: 'my-rsvp-1',
    })
    expect(
      toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz', knownRkey: null }),
    ).toEqual({
      did: 'did:plc:abc',
      rkey: 'xyz',
      status: null,
      knownRkey: null,
    })
  })

  it('rejects malformed known rkeys', () => {
    // '.' and '..' are the spec's named exclusions — the lax-regex
    // approach this guard replaced let them through.
    for (const knownRkey of ['', 'bad key', 'a/b', '.', '..', 42, {}]) {
      expect(() =>
        toRsvpInput({ did: 'did:plc:abc', rkey: 'xyz', knownRkey }),
      ).toThrow()
    }
  })

  it('rejects non-object input instead of crashing', () => {
    // The sentence is zod's now, not ours: the shape rules are stated by the
    // schema rather than by a hand-written guard, and nothing reads the
    // message (see venue-actions.tsx).
    expect(() => toRsvpInput(null)).toThrow()
    expect(() => toRsvpInput('going')).toThrow()
  })

  it('rejects qualified token refs on the write path', () => {
    expect(() =>
      toRsvpInput({
        did: 'did:plc:abc',
        rkey: 'xyz',
        status: 'community.lexicon.calendar.rsvp#going',
      }),
    ).toThrow()
  })
})

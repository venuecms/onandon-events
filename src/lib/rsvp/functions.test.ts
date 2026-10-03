import { describe, expect, it } from 'vitest'
import { toRsvpInput } from './functions'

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

  it('rejects non-object input instead of crashing', () => {
    expect(() => toRsvpInput(null)).toThrow('invalid rsvp input')
    expect(() => toRsvpInput('going')).toThrow('invalid rsvp input')
  })

  it('rejects qualified token refs on the write path', () => {
    expect(() =>
      toRsvpInput({
        did: 'did:plc:abc',
        rkey: 'xyz',
        status: 'community.lexicon.calendar.rsvp#going',
      }),
    ).toThrow('invalid rsvp status')
  })
})

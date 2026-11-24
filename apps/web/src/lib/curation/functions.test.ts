import { describe, expect, it } from 'vitest'
import {
  earlierInputInputSchema,
  followInputInputSchema,
  saveInputInputSchema,
} from '@onandon/events-contracts'

// The coercers these cases were written against are schemas in
// @onandon/events-contracts now, parsed here exactly as the server fns parse them. They
// stay as a second reading of the rules, independent of that package's own
// equivalence suite.

const toSaveInput = (data: unknown) => saveInputInputSchema.parse(data)
const toFollowInput = (data: unknown) => followInputInputSchema.parse(data)
const toEarlierInput = (data: unknown) => earlierInputInputSchema.parse(data)

describe('toSaveInput', () => {
  it('passes through a valid save toggle', () => {
    expect(
      toSaveInput({ did: ' did:plc:abc ', rkey: 'xyz', saved: true }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', saved: true })
    expect(
      toSaveInput({ did: 'did:plc:abc', rkey: 'xyz', saved: false }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', saved: false })
  })

  it('rejects missing identifiers and non-boolean saved', () => {
    expect(() => toSaveInput({ did: '', rkey: 'xyz', saved: true })).toThrow()
    expect(() =>
      toSaveInput({ did: 'did:plc:abc', rkey: ' ', saved: true }),
    ).toThrow()
    expect(() =>
      toSaveInput({ did: 'did:plc:abc', rkey: 'xyz', saved: 'yes' }),
    ).toThrow()
    expect(() => toSaveInput({ did: 'did:plc:abc', rkey: 'xyz' })).toThrow()
  })

  it('rejects non-object input instead of crashing', () => {
    // The sentence is zod's now, not ours: the shape rules are stated by the
    // schema rather than by a hand-written guard, and nothing reads the
    // message (see venue-actions.tsx).
    expect(() => toSaveInput(null)).toThrow()
    expect(() => toSaveInput('save')).toThrow()
  })
})

describe('toFollowInput', () => {
  it('passes through a valid follow toggle', () => {
    expect(toFollowInput({ did: ' did:plc:venue ', following: true })).toEqual({
      did: 'did:plc:venue',
      following: true,
    })
  })

  it('rejects missing did and non-boolean following', () => {
    expect(() => toFollowInput({ did: '', following: true })).toThrow()
    expect(() =>
      toFollowInput({ did: 'did:plc:venue', following: 1 }),
    ).toThrow()
    expect(() => toFollowInput({ did: 'did:plc:venue' })).toThrow()
    expect(() => toFollowInput(undefined)).toThrow()
  })
})

describe('toEarlierInput (VEN-1103)', () => {
  it('passes a cursor through and treats everything else as a first page', () => {
    expect(toEarlierInput({ cursor: 'v1|1|1|2|at://x' })).toEqual({
      cursor: 'v1|1|1|2|at://x',
    })
    expect(toEarlierInput({})).toEqual({})
    expect(toEarlierInput(undefined)).toEqual({})
    expect(toEarlierInput(null)).toEqual({})
    // Junk cursors degrade to the first page on decode; blank ones never even
    // reach it. cleanParam's rules, like the other cursor validators: strings
    // trim, numbers stringify (and then fail decode), the rest drop.
    expect(toEarlierInput({ cursor: '  ' })).toEqual({})
    expect(toEarlierInput({ cursor: ' v1|x ' })).toEqual({ cursor: 'v1|x' })
    expect(toEarlierInput({ cursor: 7 })).toEqual({ cursor: '7' })
    expect(toEarlierInput({ cursor: {} })).toEqual({})
  })

  it('rejects non-object input instead of crashing', () => {
    expect(() => toEarlierInput('page2')).toThrow()
  })
})

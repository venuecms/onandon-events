import { describe, expect, it } from 'vitest'
import {
  earlierInputInputSchema,
  followInputInputSchema,
  saveInputInputSchema,
} from '@atoll/contracts'
import { friendEventLimit, friendOnlyPublishers } from './functions'

// The coercers these cases were written against are schemas in
// @atoll/contracts now, parsed here exactly as the server fns parse them. They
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

describe('friendEventLimit (VEN-1086)', () => {
  it('reads every publisher to the full cap while the list is short', () => {
    // One band is read as deeply as a followed venue would be.
    expect(friendEventLimit(1)).toBe(50)
    expect(friendEventLimit(6)).toBe(50)
  })

  it('reads each publisher less deeply past the budget, never none of them', () => {
    // The trade: a publisher's furthest-out events rather than a publisher
    // missing altogether.
    expect(friendEventLimit(20)).toBe(15)
    expect(friendEventLimit(300)).toBe(1)
    expect(friendEventLimit(100_000)).toBe(1)
  })

  it('answers the plain cap for an empty list', () => {
    expect(friendEventLimit(0)).toBe(50)
    expect(friendEventLimit(-1)).toBe(50)
  })

  it('holds the leg inside its row budget', () => {
    // The bound this leg has and the venue leg does not: the list grows with
    // the store's publishers rather than with anything the viewer did.
    for (const publishers of [1, 5, 6, 7, 20, 299, 300, 5000]) {
      expect(publishers * friendEventLimit(publishers)).toBeLessThanOrEqual(
        Math.max(300, publishers),
      )
    }
  })
})

describe('friendOnlyPublishers (VEN-1086)', () => {
  it('leaves out the publishers the venue leg already reads', () => {
    // Those come back at the deeper venue cap, so reading them here spends the
    // friend leg's budget on rows the dedupe throws away.
    expect(
      friendOnlyPublishers(['did:plc:a', 'did:plc:b'], ['did:plc:b']),
    ).toEqual(['did:plc:a'])
  })

  it('keeps the overlap from diluting the friend leg', () => {
    // 20 publishers the viewer also follows in-app would otherwise read the one
    // friend-only publisher 20 times shallower, for rows already in hand.
    const overlap = Array.from({ length: 20 }, (_, i) => `did:plc:v${i}`)
    const friendOnly = friendOnlyPublishers(
      [...overlap, 'did:plc:band'],
      overlap,
    )
    expect(friendOnly).toEqual(['did:plc:band'])
    expect(friendEventLimit(friendOnly.length)).toBe(50)
    expect(friendEventLimit(overlap.length + 1)).toBeLessThan(50)
  })

  it('is the whole set when nothing overlaps', () => {
    expect(friendOnlyPublishers(['did:plc:a'], [])).toEqual(['did:plc:a'])
  })
})

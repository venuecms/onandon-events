import { describe, expect, it } from 'vitest'
import { friendEventLimit, friendOnlyPublishers } from './for-you.ts'

describe('friendEventLimit (VEN-1086)', () => {
  it('reads every publisher to the full cap while the list is short', () => {
    expect(friendEventLimit(1)).toBe(50)
    expect(friendEventLimit(6)).toBe(50)
  })

  it('reads each publisher less deeply past the budget, never none of them', () => {
    expect(friendEventLimit(20)).toBe(15)
    expect(friendEventLimit(300)).toBe(1)
    expect(friendEventLimit(100_000)).toBe(1)
  })

  it('answers the plain cap for an empty list', () => {
    expect(friendEventLimit(0)).toBe(50)
    expect(friendEventLimit(-1)).toBe(50)
  })

  it('holds the leg inside its row budget', () => {
    for (const publishers of [1, 5, 6, 7, 20, 299, 300, 5000]) {
      expect(publishers * friendEventLimit(publishers)).toBeLessThanOrEqual(
        Math.max(300, publishers),
      )
    }
  })
})

describe('friendOnlyPublishers (VEN-1086)', () => {
  it('leaves out the publishers the venue leg already reads', () => {
    expect(
      friendOnlyPublishers(['did:plc:a', 'did:plc:b'], ['did:plc:b']),
    ).toEqual(['did:plc:a'])
  })

  it('keeps the overlap from diluting the friend leg', () => {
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

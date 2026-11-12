import { describe, expect, it } from 'vitest'
import { DamageMask, MASK_CELL } from './damage'
import { HOLE_MIN, HOLE_POINTS, SMASH_GRID, SMASH_RADIUS } from './fragments'

describe('DamageMask', () => {
  it('starts with the whole page intact', () => {
    const mask = new DamageMask(800, 600)
    for (const [x, y] of [
      [0, 0],
      [400, 300],
      [799, 599],
    ]) {
      expect(mask.isWhole(x, y)).toBe(true)
    }
  })

  // Asked about per tile per click, including for points the caller worked
  // out from a pointer position — so it has to answer rather than throw.
  it('calls somewhere it has no cell for whole', () => {
    const mask = new DamageMask(100, 100, 10)
    expect(mask.isWhole(10_000, 10_000)).toBe(true)
    expect(mask.isWhole(-1, -1)).toBe(true)
  })

  // What actually comes off the page is the hole, which reaches further out
  // than the tiles it replaces. Page inside the ring but outside any tile is
  // gone all the same, and a mask that still called it whole would let a
  // later overlapping click cut it and throw invisible glass.
  describe('breakRing', () => {
    const square = (
      cx: number,
      cy: number,
      r: number,
    ): Array<[number, number]> => [
      [cx - r, cy - r],
      [cx + r, cy - r],
      [cx + r, cy + r],
      [cx - r, cy + r],
    ]

    it('breaks everything inside the ring', () => {
      const mask = new DamageMask(800, 600)
      mask.breakRing(square(400, 300, 100))
      expect(mask.isWhole(400, 300)).toBe(false)
      expect(mask.isWhole(320, 300)).toBe(false)
      expect(mask.isWhole(400, 380)).toBe(false)
    })

    it('leaves the page outside it alone', () => {
      const mask = new DamageMask(800, 600)
      mask.breakRing(square(400, 300, 100))
      expect(mask.isWhole(400, 300 - 100 - MASK_CELL * 2)).toBe(true)
      expect(mask.isWhole(400 + 100 + MASK_CELL * 2, 300)).toBe(true)
      expect(mask.isWhole(100, 100)).toBe(true)
    })

    // The ring is ragged, so it is not always convex and a scanline that
    // assumed it was would fill across a notch.
    it('follows a concave ring instead of its hull', () => {
      const mask = new DamageMask(400, 400, 4)
      // A chevron: the notch between the two arms is outside it.
      mask.breakRing([
        [100, 100],
        [300, 100],
        [300, 300],
        [200, 150],
        [100, 300],
      ])
      expect(mask.isWhole(120, 250)).toBe(false)
      expect(mask.isWhole(280, 250)).toBe(false)
      // In the notch, which the ring goes around rather than through.
      expect(mask.isWhole(200, 280)).toBe(true)
    })

    it('ignores a ring clipped to nothing, and one off the page', () => {
      const mask = new DamageMask(100, 100, 10)
      mask.breakRing([])
      mask.breakRing([
        [5, 5],
        [9, 9],
      ])
      mask.breakRing(square(-500, -500, 50))
      expect(mask.isWhole(5, 5)).toBe(true)
    })
  })

  // Cells answer by their own centre, so the answer for a point near the rim
  // of a hole can be wrong by half a cell's diagonal. That has to stay well
  // under the margin the ring is guaranteed to clear the cut by, or a tile
  // the hole did erase could come back as whole — and well under a tile, so
  // a hole cannot take a neighbour the cut never reached with it.
  it('resolves finer than the margin it has to answer within', () => {
    const slop = (MASK_CELL * Math.SQRT2) / 2
    const margin =
      SMASH_RADIUS * HOLE_MIN * Math.cos(Math.PI / HOLE_POINTS) - SMASH_RADIUS
    expect(slop).toBeLessThan(margin / 4)
    expect(slop).toBeLessThan((2 * SMASH_RADIUS) / SMASH_GRID / 4)
  })
})

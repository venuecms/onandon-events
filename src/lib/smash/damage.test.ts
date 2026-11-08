import { describe, expect, it } from 'vitest'
import { DamageMask, MASK_CELL } from './damage'
import { SMASH_GRID, SMASH_RADIUS } from './fragments'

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

  it('remembers the rectangles that have been broken', () => {
    const mask = new DamageMask(800, 600)
    mask.breakRect(100, 100, 40, 40)
    expect(mask.isWhole(101, 101)).toBe(false)
    expect(mask.isWhole(120, 120)).toBe(false)
    expect(mask.isWhole(139, 139)).toBe(false)
    expect(mask.isWhole(300, 300)).toBe(true)
  })

  it('leaves the page beside a break alone', () => {
    const mask = new DamageMask(800, 600)
    mask.breakRect(200, 200, 50, 50)
    // A clear cell away on each side, so rounding the rect out to the grid
    // can't be mistaken for the damage spreading.
    expect(mask.isWhole(200 - MASK_CELL * 2, 225)).toBe(true)
    expect(mask.isWhole(250 + MASK_CELL * 2, 225)).toBe(true)
    expect(mask.isWhole(225, 200 - MASK_CELL * 2)).toBe(true)
    expect(mask.isWhole(225, 250 + MASK_CELL * 2)).toBe(true)
  })

  // A tile that only clipped a cell still took pixels out of it, so the cell
  // has to count as broken — a mask that rounded inward would let the next
  // click cut the same sliver again.
  it('covers every cell a rect touches, however it falls on the grid', () => {
    const mask = new DamageMask(100, 100, 10)
    // Straddles four cells without filling any of them.
    mask.breakRect(15, 15, 10, 10)
    for (const [x, y] of [
      [11, 11],
      [21, 11],
      [11, 21],
      [21, 21],
    ]) {
      expect(mask.isWhole(x, y)).toBe(false)
    }
  })

  it('keeps damage outside the page out of its own memory', () => {
    const mask = new DamageMask(100, 100, 10)
    mask.breakRect(-500, -500, 10, 10)
    expect(mask.isWhole(5, 5)).toBe(true)
  })

  // Asked about per tile per click, including for points the caller worked
  // out from a pointer position — so it has to answer rather than throw.
  it('calls somewhere it has no cell for whole', () => {
    const mask = new DamageMask(100, 100, 10)
    expect(mask.isWhole(10_000, 10_000)).toBe(true)
    expect(mask.isWhole(-1, -1)).toBe(true)
  })

  it('resolves finer than the tiles it has to tell apart', () => {
    // A first cut off the page is (2 * SMASH_RADIUS) / SMASH_GRID across. A
    // mask coarser than that could not tell one tile from its neighbour, and
    // breaking either would mark both.
    expect(MASK_CELL).toBeLessThan((2 * SMASH_RADIUS) / SMASH_GRID)
  })
})

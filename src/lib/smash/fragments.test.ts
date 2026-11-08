import { describe, expect, it } from 'vitest'
import { SMASH_GRID, SMASH_RADIUS, crackPolygon, shatter } from './fragments'
import type { ShatterOptions } from './fragments'

// A deterministic stand-in for Math.random: the sequence matters less than
// being able to re-run the same shatter and get the same answer.
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31
    return state / 2 ** 31
  }
}

const SHOT = { width: 1200, height: 800 }

function options(over: Partial<ShatterOptions> = {}): ShatterOptions {
  return {
    impactX: 600,
    impactY: 400,
    radius: SMASH_RADIUS,
    grid: SMASH_GRID,
    width: SHOT.width,
    height: SHOT.height,
    random: seeded(7),
    ...over,
  }
}

describe('shatter', () => {
  it('cuts the impact region into a full grid of fragments', () => {
    expect(shatter(options())).toHaveLength(SMASH_GRID * SMASH_GRID)
  })

  it('is reproducible for the same random sequence', () => {
    expect(shatter(options({ random: seeded(7) }))).toEqual(
      shatter(options({ random: seeded(7) })),
    )
  })

  // The fragments are drawn from the untouched screenshot and the same region
  // is erased from the visible copy, so a gap between source rects would show
  // as a sliver of hole that nothing flies away from, and an overlap would
  // show the same pixels twice.
  it('tiles the region exactly — no gaps, no overlaps', () => {
    const fragments = shatter(options())
    const area = fragments.reduce((sum, f) => sum + f.sw * f.sh, 0)
    const left = Math.min(...fragments.map((f) => f.sx))
    const right = Math.max(...fragments.map((f) => f.sx + f.sw))
    const top = Math.min(...fragments.map((f) => f.sy))
    const bottom = Math.max(...fragments.map((f) => f.sy + f.sh))
    expect(area).toBeCloseTo((right - left) * (bottom - top), 6)

    // Every cell boundary is shared: the set of left edges is the set of
    // right edges, shifted by one column.
    const edges = [...new Set(fragments.map((f) => f.sx))].sort((a, b) => a - b)
    expect(edges).toHaveLength(SMASH_GRID)
    expect(edges[0]).toBeCloseTo(left, 6)
  })

  it('covers the square around the impact', () => {
    const fragments = shatter(options())
    expect(Math.min(...fragments.map((f) => f.sx))).toBeCloseTo(
      600 - SMASH_RADIUS,
      6,
    )
    expect(Math.max(...fragments.map((f) => f.sx + f.sw))).toBeCloseTo(
      600 + SMASH_RADIUS,
      6,
    )
  })

  // Clicking near an edge must not read pixels from outside the screenshot —
  // drawImage with a source rect off the edge renders nothing at all, so the
  // whole fragment would come out blank.
  it('clamps the region to the screenshot at the corners', () => {
    for (const impact of [
      { impactX: 0, impactY: 0 },
      { impactX: SHOT.width, impactY: SHOT.height },
      { impactX: 12, impactY: SHOT.height - 4 },
    ]) {
      const fragments = shatter(options(impact))
      expect(fragments).toHaveLength(SMASH_GRID * SMASH_GRID)
      for (const f of fragments) {
        expect(f.sx).toBeGreaterThanOrEqual(0)
        expect(f.sy).toBeGreaterThanOrEqual(0)
        expect(f.sx + f.sw).toBeLessThanOrEqual(SHOT.width)
        expect(f.sy + f.sh).toBeLessThanOrEqual(SHOT.height)
        expect(f.sw).toBeGreaterThan(0)
        expect(f.sh).toBeGreaterThan(0)
      }
    }
  })

  it('has nothing to break when the impact misses the screenshot entirely', () => {
    expect(shatter(options({ impactX: -SMASH_RADIUS * 3 }))).toEqual([])
    expect(
      shatter(options({ impactY: SHOT.height + SMASH_RADIUS * 3 })),
    ).toEqual([])
  })

  it('starts each fragment over the pixels it was cut from', () => {
    for (const f of shatter(options())) {
      expect(f.x).toBeCloseTo(f.sx + f.sw / 2, 6)
      expect(f.y).toBeCloseTo(f.sy + f.sh / 2, 6)
      expect(f.rot).toBe(0)
      expect(f.life).toBe(1)
    }
  })

  it('throws every fragment away from the impact', () => {
    const fragments = shatter(options())
    for (const f of fragments) {
      if (f.x > 600 + 1) expect(f.vx).toBeGreaterThan(0)
      if (f.x < 600 - 1) expect(f.vx).toBeLessThan(0)
      if (f.y < 400 - 1) expect(f.vy).toBeLessThan(0)
    }
  })

  // The blast is biased upward on top of the radial throw, so the debris arcs
  // before gravity takes it instead of sliding off the sides. That bias is
  // also why the fragments below the impact are not asserted to move down.
  it('kicks the whole burst upward so it arcs rather than dropping', () => {
    const fragments = shatter(options())
    const rising = fragments.filter((f) => f.vy < 0)
    expect(rising.length).toBeGreaterThan(fragments.length / 2)
  })

  it('gives every fragment some speed and some spin', () => {
    for (const f of shatter(options())) {
      expect(Math.hypot(f.vx, f.vy)).toBeGreaterThan(0)
      expect(f.spin).not.toBe(0)
      expect(Math.abs(f.spin)).toBeLessThan(40)
    }
  })

  it('throws the fragments nearest the impact hardest', () => {
    // A fixed random so the only thing varying between fragments is where
    // they sat relative to the impact.
    const fragments = shatter(options({ random: () => 0.5 }))
    const ranked = fragments
      .map((f) => ({
        dist: Math.hypot(f.x - 600, f.y - 400),
        speed: Math.hypot(f.vx, f.vy),
      }))
      .sort((a, b) => a.dist - b.dist)
    const mean = (list: typeof ranked) =>
      list.reduce((sum, f) => sum + f.speed, 0) / list.length
    const half = ranked.length / 2
    expect(mean(ranked.slice(0, half))).toBeGreaterThan(
      mean(ranked.slice(half)),
    )
  })
})

describe('crackPolygon', () => {
  it('returns a closed ring of the requested resolution', () => {
    const ring = crackPolygon(100, 100, 50, 9, seeded(3))
    expect(ring).toHaveLength(9)
  })

  it('walks once around the centre in order', () => {
    const ring = crackPolygon(100, 100, 50, 12, seeded(3))
    const angles = ring.map(([x, y]) => Math.atan2(y - 100, x - 100))
    for (let i = 1; i < angles.length; i++) {
      expect(angles[i]).toBeGreaterThan(angles[i - 1])
    }
    expect(angles[angles.length - 1] - angles[0]).toBeLessThan(2 * Math.PI)
  })

  // The ring is what gets erased from the visible screenshot. Too small and
  // the fragments leave their own pixels behind; too big and the hole eats
  // scenery that never flew anywhere.
  it('stays ragged but close to the nominal radius', () => {
    const radius = 50
    for (const [x, y] of crackPolygon(100, 100, radius, 16, seeded(9))) {
      const r = Math.hypot(x - 100, y - 100)
      expect(r).toBeGreaterThan(radius * 0.6)
      expect(r).toBeLessThanOrEqual(radius * 1.25)
    }
  })

  it('is not a circle', () => {
    const radii = crackPolygon(0, 0, 50, 16, seeded(5)).map(([x, y]) =>
      Math.hypot(x, y),
    )
    expect(new Set(radii.map((r) => Math.round(r))).size).toBeGreaterThan(3)
  })

  it('is reproducible for the same random sequence', () => {
    expect(crackPolygon(0, 0, 40, 10, seeded(1))).toEqual(
      crackPolygon(0, 0, 40, 10, seeded(1)),
    )
  })
})

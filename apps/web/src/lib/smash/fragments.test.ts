import { describe, expect, it } from 'vitest'
import {
  MIN_SHARD,
  RESPLIT,
  SMASH_GRID,
  SMASH_RADIUS,
  HOLE_MIN,
  HOLE_POINTS,
  HOLE_SPREAD,
  HOLE_WOBBLE,
  crackPolygon,
  shardReach,
  shardsInRange,
  shatter,
  splitShard,
} from './fragments'
import type { Fragment, ShatterOptions } from './fragments'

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

function shard(over: Partial<Fragment> = {}): Fragment {
  return {
    sx: 100,
    sy: 200,
    sw: 24,
    sh: 24,
    x: 112,
    y: 212,
    vx: 0,
    vy: 0,
    rot: 0,
    spin: 0,
    ...over,
  }
}

describe('shatter', () => {
  it('cuts a disc out of the grid it lays over the impact', () => {
    const cut = shatter(options())
    // A disc's share of its bounding square, give or take the tiles its rim
    // passes through.
    expect(cut.length).toBeGreaterThan(SMASH_GRID * SMASH_GRID * 0.7)
    expect(cut.length).toBeLessThan(SMASH_GRID * SMASH_GRID)
    for (const f of cut) {
      expect(Math.hypot(f.x - 600, f.y - 400)).toBeLessThanOrEqual(SMASH_RADIUS)
    }
  })

  // Everything cut here is erased from the page by a crackPolygon of the same
  // radius. A tile outside that ring would fly away as debris and stay on the
  // page at the same time — and the damage mask would then refuse to ever cut
  // it again, leaving the duplicate there for the session.
  it('cuts nothing the hole in its place will not reach', () => {
    // The ring's straight edges cut the corner between two of its points, so
    // its guaranteed reach is the inradius of the smallest ring it can make
    // — and the widest the gap between two neighbours can be is their even
    // spacing stretched by the wobble, since one may wander forward by half
    // of it while the next wanders back.
    const widest = ((1 + HOLE_WOBBLE) / 2) * ((Math.PI * 2) / HOLE_POINTS)
    const reach = SMASH_RADIUS * HOLE_MIN * Math.cos(widest)
    for (const f of shatter(options())) {
      const corner = Math.hypot(f.x - 600, f.y - 400) + shardReach(f)
      expect(corner).toBeLessThanOrEqual(reach)
    }
  })

  // The hole is necessarily wider than the glass it accounts for, and the
  // damage mask records the hole — so the wider it is, the more of the page
  // comes off without ever becoming debris.
  it('leaves a hole close to the size of the shards it threw', () => {
    const cut = shatter(options())
    const area = cut.reduce((sum, f) => sum + f.sw * f.sh, 0)
    const mean = SMASH_RADIUS * (HOLE_MIN + HOLE_SPREAD / 2)
    expect((Math.PI * mean * mean) / area).toBeLessThan(1.45)
  })

  // The headline of VEN-1073: the debris is grit, not tiles. Pinned against
  // the radius rather than as a bare number, since the two together are what
  // decide how big a piece actually is.
  it('cuts the page into shards small enough to read as broken glass', () => {
    const across = (2 * SMASH_RADIUS) / SMASH_GRID
    expect(across).toBeLessThan(30)
    expect(across).toBeGreaterThan(2 * MIN_SHARD)
    for (const f of shatter(options())) {
      expect(f.sw).toBeLessThan(30)
      expect(f.sh).toBeLessThan(30)
    }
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
  // The fragments come off a grid even though only a disc of it is cut, so
  // no two of them show the same pixels and none of them straddles a cell
  // boundary — an overlap would show the same pixels twice, in two places.
  it('tiles the region exactly — no gaps, no overlaps', () => {
    const fragments = shatter(options())
    const left = Math.min(...fragments.map((f) => f.sx))
    const right = Math.max(...fragments.map((f) => f.sx + f.sw))
    const cols = [...new Set(fragments.map((f) => f.sx))].sort((a, b) => a - b)
    const rows = [...new Set(fragments.map((f) => f.sy))].sort((a, b) => a - b)
    expect(cols).toHaveLength(SMASH_GRID)
    expect(rows).toHaveLength(SMASH_GRID)
    expect(cols[0]).toBeCloseTo(left, 6)
    // Each column's right edge is the next column's left edge.
    for (let i = 1; i < cols.length; i++) {
      const edge = fragments.find((f) => f.sx === cols[i - 1])!
      expect(cols[i]).toBeCloseTo(edge.sx + edge.sw, 6)
    }
    expect(cols[cols.length - 1]).toBeLessThan(right)

    // One fragment per cell, so the whole cut is a set of distinct cells.
    const cells = new Set(fragments.map((f) => `${f.sx},${f.sy}`))
    expect(cells.size).toBe(fragments.length)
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
      expect(fragments.length).toBeGreaterThan(0)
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
    }
  })

  // Every one of them, not most: a pane breaks away from whatever hit it, and
  // the scatter on a cut is small enough that none of it comes back inward.
  it('throws every fragment away from the impact', () => {
    for (const f of shatter(options())) {
      const dist = Math.hypot(f.x - 600, f.y - 400)
      if (dist < 1) continue
      // The speed along the line out of the impact, which is what "away"
      // means once the direction is allowed to stray from it.
      const outward = ((f.x - 600) * f.vx + (f.y - 400) * f.vy) / dist
      expect(outward).toBeGreaterThan(0)
    }
  })

  // Outward and nothing else (VEN-1073). The throw used to carry a common
  // upward kick so the burst arced before gravity took it; with no gravity
  // left, a bias in any direction would walk the mess off the impact.
  it('throws the burst evenly in every direction', () => {
    const fragments = shatter(options())
    const drift = fragments.reduce(
      (sum, f) => ({ vx: sum.vx + f.vx, vy: sum.vy + f.vy }),
      { vx: 0, vy: 0 },
    )
    const mean =
      fragments.reduce((sum, f) => sum + Math.hypot(f.vx, f.vy), 0) /
      fragments.length
    // The sum of a symmetric fan is nothing much next to one shard's speed.
    expect(Math.hypot(drift.vx, drift.vy) / fragments.length).toBeLessThan(
      mean * 0.2,
    )
  })

  it('gives every fragment some speed and some spin', () => {
    for (const f of shatter(options())) {
      expect(Math.hypot(f.vx, f.vy)).toBeGreaterThan(0)
      expect(f.spin).not.toBe(0)
      expect(Math.abs(f.spin)).toBeLessThan(20)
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

  // Debris no longer fades, so the page under it must only ever come off
  // once: a second cut of the same pixels would throw a copy of scenery that
  // is already lying on the floor.
  describe('over ground that is already broken', () => {
    it('cuts nothing where the page has already come off', () => {
      expect(shatter(options({ intact: () => false }))).toEqual([])
    })

    it('still cuts the half of the impact that is whole', () => {
      const fragments = shatter(options({ intact: (x) => x < 600 }))
      expect(fragments.length).toBeGreaterThan(0)
      expect(fragments.length).toBeLessThan(SMASH_GRID * SMASH_GRID)
      for (const f of fragments) expect(f.x).toBeLessThan(600)
    })

    it('asks about the middle of each tile, not the click', () => {
      const asked: Array<[number, number]> = []
      const fragments = shatter(
        options({
          intact: (x, y) => {
            asked.push([x, y])
            return true
          },
        }),
      )
      // Only the tiles inside the disc are cut, so only those are asked
      // about — the corners of the grid are never candidates at all.
      expect(asked.length).toBeGreaterThan(SMASH_GRID * SMASH_GRID * 0.7)
      expect(asked.length).toBeLessThan(SMASH_GRID * SMASH_GRID)
      expect(asked).toEqual(fragments.map((f) => [f.x, f.y]))
    })
  })
})

describe('splitShard', () => {
  const impact = { impactX: 112, impactY: 212, radius: SMASH_RADIUS }

  it('breaks a shard into a grid of smaller ones', () => {
    const pieces = splitShard(shard(), { ...impact, random: seeded(3) })
    expect(pieces).toHaveLength(RESPLIT * RESPLIT)
    for (const piece of pieces) {
      expect(piece.sw).toBeCloseTo(24 / RESPLIT, 6)
      expect(piece.sh).toBeCloseTo(24 / RESPLIT, 6)
    }
  })

  // The pieces show the parent's pixels — that is what makes the second hit
  // look like the same glass coming apart rather than fresh debris.
  it('splits the pixels the parent was showing, and only those', () => {
    const parent = shard()
    const pieces = splitShard(parent, { ...impact, random: seeded(3) })
    const area = pieces.reduce((sum, p) => sum + p.sw * p.sh, 0)
    expect(area).toBeCloseTo(parent.sw * parent.sh, 6)
    for (const p of pieces) {
      expect(p.sx).toBeGreaterThanOrEqual(parent.sx)
      expect(p.sy).toBeGreaterThanOrEqual(parent.sy)
      expect(p.sx + p.sw).toBeLessThanOrEqual(parent.sx + parent.sw + 1e-9)
      expect(p.sy + p.sh).toBeLessThanOrEqual(parent.sy + parent.sh + 1e-9)
    }
    // Four distinct quarters, not the same one four times.
    expect(new Set(pieces.map((p) => `${p.sx},${p.sy}`)).size).toBe(
      pieces.length,
    )
  })

  it('starts the pieces inside the shard they came from', () => {
    const parent = shard()
    for (const p of splitShard(parent, { ...impact, random: seeded(3) })) {
      expect(Math.hypot(p.x - parent.x, p.y - parent.y)).toBeLessThanOrEqual(
        shardReach(parent),
      )
    }
  })

  // A shard that has been tumbling is not axis-aligned any more, so its
  // pieces have to be placed through its rotation or they appear beside it.
  it('places the pieces through the parent’s own rotation', () => {
    const parent = shard({ rot: Math.PI / 2 })
    const pieces = splitShard(parent, { ...impact, random: () => 0.5 })
    for (const p of pieces) {
      expect(p.rot).toBeCloseTo(parent.rot, 10)
      expect(Math.hypot(p.x - parent.x, p.y - parent.y)).toBeLessThanOrEqual(
        shardReach(parent),
      )
    }
    // A quarter turn clockwise — y runs down the screen — carries the
    // top-left quarter of the source round to the top right. Placed without
    // the parent's rotation it would still be to the left of the centre.
    const topLeft = pieces.find((p) => p.sx === parent.sx && p.sy === parent.sy)
    expect(topLeft).toBeDefined()
    expect(topLeft!.x).toBeGreaterThan(parent.x)
    expect(topLeft!.y).toBeLessThan(parent.y)
  })

  it('wakes the pieces up and scatters them in every direction', () => {
    const parent = shard({ x: 300, y: 300, vx: 0, vy: 0, spin: 0 })
    const pieces = splitShard(parent, {
      impactX: 200,
      impactY: 300,
      radius: SMASH_RADIUS,
      random: seeded(5),
    })
    for (const p of pieces) {
      expect(Math.hypot(p.vx, p.vy)).toBeGreaterThan(0)
      expect(p.spin).not.toBe(0)
    }
  })

  // Loose glass has no grain to break along, so a hit on it throws pieces
  // every which way rather than away from the cursor the way a cut off the
  // page does — and with no bias at all, so that clicking the same spot over
  // and over cannot ratchet its glass out of reach. See PILE_SPRAY.
  it('scatters a pile without pushing it anywhere', () => {
    const random = seeded(11)
    const thrown: Array<{ vx: number; vy: number }> = []
    for (let i = 0; i < 400; i++) {
      const parent = shard({ x: 300, y: 300 })
      thrown.push(
        ...splitShard(parent, {
          impactX: 200,
          impactY: 300,
          radius: SMASH_RADIUS,
          random,
        }),
      )
    }
    const mean = thrown.reduce((sum, p) => sum + Math.hypot(p.vx, p.vy), 0)
    // Struck from the left. If the scatter leaned outward at all, this sum
    // would grow with the sample instead of staying near nothing.
    const outward = thrown.reduce((sum, p) => sum + p.vx, 0)
    expect(Math.abs(outward)).toBeLessThan(mean * 0.1)
    // Pieces really do go both ways, rather than all of them sitting still.
    expect(thrown.filter((p) => p.vx < 0).length).toBeGreaterThan(
      thrown.length * 0.3,
    )
    expect(thrown.filter((p) => p.vx > 0).length).toBeGreaterThan(
      thrown.length * 0.3,
    )
  })

  // Otherwise a shard halves forever under a cursor held in one place, down
  // to source rects too small to sample and a fragment count that only grows.
  it('scatters dust whole instead of cutting it smaller', () => {
    const dust = shard({ sw: MIN_SHARD, sh: MIN_SHARD })
    const pieces = splitShard(dust, { ...impact, random: seeded(3) })
    expect(pieces).toHaveLength(1)
    expect(pieces[0].sw).toBe(dust.sw)
    expect(pieces[0].sh).toBe(dust.sh)
    expect(Math.hypot(pieces[0].vx, pieces[0].vy)).toBeGreaterThan(0)
  })

  it('leaves the shard it was given alone', () => {
    const parent = shard()
    const before = { ...parent }
    splitShard(parent, { ...impact, random: seeded(3) })
    expect(parent).toEqual(before)
  })
})

describe('shardsInRange', () => {
  it('splits the debris into what the click reached and what it did not', () => {
    const near = shard({ x: 100, y: 100 })
    const far = shard({ x: 900, y: 100 })
    const { hit, missed } = shardsInRange([near, far], 110, 100, 50)
    expect(hit).toEqual([near])
    expect(missed).toEqual([far])
  })

  it('reaches exactly as far as the radius', () => {
    const edge = shard({ x: 150, y: 100 })
    expect(shardsInRange([edge], 100, 100, 50).hit).toEqual([edge])
    expect(shardsInRange([edge], 100, 100, 49.9).missed).toEqual([edge])
  })

  it('keeps both halves in the order it found them', () => {
    const a = shard({ x: 100, y: 100 })
    const b = shard({ x: 900, y: 100 })
    const c = shard({ x: 101, y: 100 })
    const d = shard({ x: 901, y: 100 })
    const { hit, missed } = shardsInRange([a, b, c, d], 100, 100, 50)
    expect(hit).toEqual([a, c])
    expect(missed).toEqual([b, d])
  })

  it('has nothing to say about an empty floor', () => {
    expect(shardsInRange([], 10, 10, 50)).toEqual({ hit: [], missed: [] })
  })
})

describe('shardReach', () => {
  it('covers the corner of a shard at any rotation', () => {
    const f = shard({ sw: 24, sh: 10 })
    expect(shardReach(f)).toBeCloseTo(Math.hypot(24, 10) / 2, 10)
    // Far enough out that no rotation can put a corner past it.
    expect(shardReach(f)).toBeGreaterThanOrEqual(f.sw / 2)
    expect(shardReach(f)).toBeGreaterThanOrEqual(f.sh / 2)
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

  // The ring is what gets erased from the visible screenshot. Inside the
  // radius it was given and the fragments leave their own pixels behind; far
  // outside it and the hole eats scenery that never flew anywhere.
  it('stays ragged but always outside the radius it was given', () => {
    const radius = 50
    for (const [x, y] of crackPolygon(100, 100, radius, 16, seeded(9))) {
      const r = Math.hypot(x - 100, y - 100)
      expect(r).toBeGreaterThanOrEqual(radius * HOLE_MIN)
      expect(r).toBeLessThanOrEqual(radius * (HOLE_MIN + HOLE_SPREAD))
    }
  })

  // Ragged in both of the ways it can be, since a hole that varied only in
  // radius would still read as a scalloped circle.
  it('is not a circle', () => {
    const ring = crackPolygon(0, 0, 50, 16, seeded(5))
    const radii = ring.map(([x, y]) => Math.hypot(x, y))
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(
      50 * HOLE_SPREAD * 0.5,
    )
    const angles = ring.map(([x, y]) => Math.atan2(y, x))
    const gaps = angles.slice(1).map((angle, i) => angle - angles[i])
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(0)
  })

  it('is reproducible for the same random sequence', () => {
    expect(crackPolygon(0, 0, 40, 10, seeded(1))).toEqual(
      crackPolygon(0, 0, 40, 10, seeded(1)),
    )
  })
})

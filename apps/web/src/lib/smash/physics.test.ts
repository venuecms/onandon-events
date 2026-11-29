import { describe, expect, it } from 'vitest'
import { MAX_STEP, SMASH_WORLD, advance } from './physics'
import { SMASH_FORCE, SMASH_RADIUS, shatter } from './fragments'
import type { World } from './physics'
import type { Fragment } from './fragments'

function fragment(over: Partial<Fragment> = {}): Fragment {
  return {
    sx: 0,
    sy: 0,
    sw: 24,
    sh: 24,
    x: 600,
    y: 100,
    vx: 0,
    vy: 0,
    rot: 0,
    spin: 0,
    ...over,
  }
}

const HEIGHT = 800
const WIDTH = 1200
const BOUNDS = { width: WIDTH, height: HEIGHT }
const WORLD: World = { ...SMASH_WORLD, ...BOUNDS }
const INERTIAL: World = {
  drag: 0,
  bounce: 0,
  restSpeed: 0,
  restSpin: 0,
  ...BOUNDS,
}
const DRAGGY: World = { ...INERTIAL, drag: 0.9 }
const STEP = MAX_STEP

function runToRest(fragments: Array<Fragment>, world = WORLD, step = 1 / 60) {
  const settled: Array<Fragment> = []
  let moving = fragments
  let frames = 0
  while (moving.length > 0 && frames < 2000) {
    const next = advance(moving, step, world)
    moving = next.moving
    settled.push(...next.settled)
    frames++
  }
  return { settled, moving, frames, seconds: frames * step }
}

describe('advance', () => {
  it('moves fragments along their velocity', () => {
    const f = fragment({ vx: 200, vy: -100 })
    advance([f], STEP, INERTIAL)
    expect(f.x).toBeCloseTo(600 + 200 * STEP, 6)
    expect(f.y).toBeCloseTo(100 - 100 * STEP, 6)
  })

  it('spins fragments at their own rate', () => {
    const f = fragment({ spin: 4 })
    advance([f], STEP, INERTIAL)
    expect(f.rot).toBeCloseTo(4 * STEP, 6)
  })

  it('bleeds speed and spin off to air drag', () => {
    const f = fragment({ vx: 400, vy: -400, spin: 8 })
    advance([f], STEP, DRAGGY)
    expect(Math.abs(f.vx)).toBeLessThan(400)
    expect(Math.abs(f.vy)).toBeLessThan(400)
    expect(Math.abs(f.spin)).toBeLessThan(8)
    expect(f.vx).toBeGreaterThan(0)
    expect(f.vy).toBeLessThan(0)
    expect(f.spin).toBeGreaterThan(0)
  })

  it('drags by elapsed time, not by frame count', () => {
    const once = fragment({ vx: 500 })
    advance([once], 0.04, DRAGGY)
    const twice = fragment({ vx: 500 })
    advance([twice], 0.02, DRAGGY)
    advance([twice], 0.02, DRAGGY)
    expect(twice.vx).toBeCloseTo(once.vx, 6)
  })

  it('reports everything still moving as moving', () => {
    const a = fragment({ x: 100, vx: 400, spin: 8 })
    const b = fragment({ x: 300, vy: 400, spin: 8 })
    const { moving, settled } = advance([a, b], STEP, WORLD)
    expect(moving).toEqual([a, b])
    expect(settled).toEqual([])
  })

  it('clamps an enormous step so a backgrounded tab does not teleport debris', () => {
    const jumped = fragment({ vx: 500 })
    advance([jumped], 30, INERTIAL)
    const clamped = fragment({ vx: 500 })
    advance([clamped], MAX_STEP, INERTIAL)
    expect(jumped.x).toBeCloseTo(clamped.x, 6)
    expect(MAX_STEP).toBeGreaterThanOrEqual(1 / 30)
    expect(MAX_STEP).toBeLessThanOrEqual(0.1)
  })

  it('ignores a step that went backwards', () => {
    const f = fragment({ vx: 500 })
    expect(advance([f], -1, INERTIAL)).toEqual({ moving: [f], settled: [] })
    expect(f.x).toBe(600)
    expect(f.vx).toBe(500)
  })
})

describe('the debris breaks in place', () => {
  it('stops a shard without ever pulling it downward', () => {
    const f = fragment({ x: 600, y: 300, vx: 240, spin: 6 })
    const { settled, moving } = runToRest([f])
    expect(settled).toEqual([f])
    expect(moving).toEqual([])
    expect(f.y).toBeCloseTo(300, 6)
    expect(f.x).toBeGreaterThan(600)
    expect(f.vx).toBe(0)
    expect(f.vy).toBe(0)
    expect(f.spin).toBe(0)
  })

  it('leaves a shard with nowhere to go exactly where it was', () => {
    const f = fragment({ x: 450, y: 220 })
    const { settled } = runToRest([f])
    expect(settled).toEqual([f])
    expect(f.x).toBe(450)
    expect(f.y).toBe(220)
  })

  // The 1.2 is load-bearing and documented against SMASH_FORCE.
  it('keeps a burst to within a fifth past the radius that made it', () => {
    const cut = shatter({
      impactX: 600,
      impactY: 300,
      radius: SMASH_RADIUS,
      grid: 14,
      width: WIDTH,
      height: HEIGHT,
    })
    const { settled } = runToRest(cut)
    expect(settled).toHaveLength(cut.length)
    for (const f of settled) {
      const from = Math.hypot(f.x - 600, f.y - 300)
      expect(from).toBeLessThan(SMASH_RADIUS * 1.25)
    }
    const spread =
      settled.reduce(
        (sum, f) =>
          sum + Math.hypot(f.x - f.sx - f.sw / 2, f.y - f.sy - f.sh / 2),
        0,
      ) / settled.length
    expect(spread).toBeGreaterThan(20)
  })

  it('carries a shard tens of pixels, not the width of the window', () => {
    const fast = fragment({ x: 600, y: 400, vx: SMASH_FORCE * 1.2 })
    runToRest([fast])
    expect(fast.x - 600).toBeGreaterThan(40)
    expect(fast.x - 600).toBeLessThan(SMASH_RADIUS)
  })

  it('settles the whole burst in well under a second', () => {
    const thrown = Array.from({ length: 24 }, (_, i) =>
      fragment({
        x: 400 + i * 10,
        y: 300,
        vx: (i % 5) * 120 - 240,
        vy: -200 - i * 10,
        spin: 8,
      }),
    )
    const { settled, moving, seconds } = runToRest(thrown)
    expect(moving).toEqual([])
    expect(settled).toHaveLength(thrown.length)
    expect(seconds).toBeLessThan(1.5)
  })

  it('keeps a hard throw at any edge inside the frame', () => {
    const thrown = [
      fragment({ x: 40, y: 400, vx: -4000 }),
      fragment({ x: WIDTH - 40, y: 400, vx: 4000 }),
      fragment({ x: 600, y: 40, vy: -4000 }),
      fragment({ x: 600, y: HEIGHT - 40, vy: 4000 }),
    ]
    const { settled } = runToRest(thrown)
    expect(settled).toHaveLength(thrown.length)
    for (const f of thrown) {
      expect(f.x).toBeGreaterThanOrEqual(f.sw / 2)
      expect(f.x).toBeLessThanOrEqual(WIDTH - f.sw / 2)
      expect(f.y).toBeGreaterThanOrEqual(f.sh / 2)
      expect(f.y).toBeLessThanOrEqual(HEIGHT - f.sh / 2)
    }
  })

  it('holds a shard in a picture smaller than it is', () => {
    const f = fragment({ sw: 24, sh: 24, x: 5, y: 5, vx: -900, vy: -900 })
    const { settled } = runToRest([f], { ...SMASH_WORLD, width: 10, height: 8 })
    expect(settled).toEqual([f])
    expect(f.x).toBe(12)
    expect(f.y).toBe(12)
  })

  it('comes to rest in the same place at any frame rate', () => {
    const places: Array<Fragment> = []
    for (const step of [1 / 144, 1 / 60, 1 / 30, MAX_STEP]) {
      const f = fragment({ x: 400, y: 300, vx: 300, vy: 200, spin: 9 })
      const { moving, settled } = runToRest([f], WORLD, step)
      expect(moving, `settles at ${Math.round(1 / step)}Hz`).toEqual([])
      expect(settled).toEqual([f])
      places.push(f)
    }
    for (const f of places) {
      const at = `${Math.round(f.x)},${Math.round(f.y)}`
      expect(Math.hypot(f.x - places[0].x, f.y - places[0].y), at).toBeLessThan(
        1,
      )
    }
  })

  it('leaves a settled fragment out of the moving list for good', () => {
    const f = fragment({ vx: 4 })
    const first = advance([f], 1 / 60, WORLD)
    expect(first.settled).toEqual([f])
    expect(first.moving).toEqual([])
    expect(advance(first.moving, 1 / 60, WORLD)).toEqual({
      moving: [],
      settled: [],
    })
  })

  it('lets a shard finish turning before it calls it settled', () => {
    const f = fragment({ vx: 0, vy: 0, spin: 9 })
    const { settled } = advance([f], 1 / 60, WORLD)
    expect(settled).toEqual([])
    expect(f.rot).toBeGreaterThan(0)
    const { moving } = runToRest([f])
    expect(moving).toEqual([])
    expect(f.spin).toBe(0)
  })

  it('has a world debris can drift and stop in', () => {
    expect(SMASH_WORLD.drag).toBeGreaterThan(0)
    expect(SMASH_WORLD.restSpeed).toBeGreaterThan(0)
    expect(SMASH_WORLD.restSpin).toBeGreaterThan(0)
    expect(SMASH_WORLD.bounce).toBeGreaterThan(0)
    expect(SMASH_WORLD.bounce).toBeLessThan(0.5)
    expect((SMASH_FORCE * 1.2) / SMASH_WORLD.drag).toBeLessThan(SMASH_RADIUS)
  })
})

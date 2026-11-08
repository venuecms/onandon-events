import { describe, expect, it } from 'vitest'
import { MAX_STEP, SMASH_WORLD, advance } from './physics'
import type { World } from './physics'
import type { Fragment } from './fragments'

function fragment(over: Partial<Fragment> = {}): Fragment {
  return {
    sx: 0,
    sy: 0,
    sw: 40,
    sh: 40,
    x: 100,
    y: 100,
    vx: 0,
    vy: 0,
    rot: 0,
    spin: 0,
    life: 1,
    ...over,
  }
}

const FLOOR = 800
// The real thing, plus three worlds with one force each so a test can pin an
// exact number instead of a direction.
const WORLD: World = { ...SMASH_WORLD, height: FLOOR }
const INERTIAL: World = { gravity: 0, drag: 0, fade: 0, height: FLOOR }
const DRAGGY: World = { ...INERTIAL, drag: 0.9 }
const FALLING: World = { ...INERTIAL, gravity: SMASH_WORLD.gravity }
// Every step below is inside the clamp, so the clamp is only ever the subject
// of the test that names it.
const STEP = MAX_STEP

describe('advance', () => {
  it('pulls fragments down', () => {
    const f = fragment()
    advance([f], STEP, FALLING)
    expect(f.vy).toBeCloseTo(SMASH_WORLD.gravity * STEP, 6)
    expect(f.y).toBeGreaterThan(100)
  })

  it('moves fragments along their velocity', () => {
    const f = fragment({ vx: 200, vy: -100 })
    advance([f], STEP, INERTIAL)
    expect(f.x).toBeCloseTo(100 + 200 * STEP, 6)
    expect(f.y).toBeCloseTo(100 - 100 * STEP, 6)
  })

  it('spins fragments at their own rate', () => {
    const f = fragment({ spin: 4 })
    advance([f], STEP, INERTIAL)
    expect(f.rot).toBeCloseTo(4 * STEP, 6)
  })

  it('bleeds speed off to air drag', () => {
    const f = fragment({ vx: 400, vy: -400 })
    advance([f], STEP, DRAGGY)
    expect(Math.abs(f.vx)).toBeLessThan(400)
    expect(Math.abs(f.vy)).toBeLessThan(400)
    // Drag slows a fragment; it never reverses one.
    expect(f.vx).toBeGreaterThan(0)
    expect(f.vy).toBeLessThan(0)
  })

  // The loop runs on requestAnimationFrame, so the step length is whatever
  // the browser hands it. Drag has to decay over elapsed time rather than
  // per frame, or debris slows faster on a 120Hz display than a 60Hz one.
  it('drags by elapsed time, not by frame count', () => {
    const once = fragment({ vx: 500 })
    advance([once], 0.04, DRAGGY)
    const twice = fragment({ vx: 500 })
    advance([twice], 0.02, DRAGGY)
    advance([twice], 0.02, DRAGGY)
    expect(twice.vx).toBeCloseTo(once.vx, 6)
  })

  it('fades fragments out and then drops them', () => {
    const f = fragment()
    const alive = advance([f], STEP, WORLD)
    expect(f.life).toBeCloseTo(1 - SMASH_WORLD.fade * STEP, 6)
    expect(alive).toEqual([f])

    const spent = fragment({ life: 0.001 })
    expect(advance([spent], STEP, WORLD)).toEqual([])
  })

  it('drops fragments that have fallen past the bottom', () => {
    const below = fragment({ y: FLOOR + 1000 })
    expect(advance([below], STEP, WORLD)).toEqual([])
  })

  it('keeps a fragment that is only just off the bottom edge', () => {
    // Half of it is still on screen; culling it there would pop.
    const f = fragment({ y: FLOOR + 10 })
    expect(advance([f], STEP, WORLD)).toEqual([f])
  })

  it('returns the survivors in order and leaves them in place', () => {
    const a = fragment({ x: 1 })
    const dead = fragment({ x: 2, life: 0 })
    const b = fragment({ x: 3 })
    expect(advance([a, dead, b], STEP, WORLD)).toEqual([a, b])
  })

  // A backgrounded tab stops getting animation frames; the first one after it
  // comes back reports the whole gap. Integrating it would teleport every
  // fragment off screen in a single step and the smash would just vanish.
  it('clamps an enormous step so a backgrounded tab does not teleport debris', () => {
    const jumped = fragment({ vx: 500 })
    advance([jumped], 30, INERTIAL)
    const clamped = fragment({ vx: 500 })
    advance([clamped], MAX_STEP, INERTIAL)
    expect(jumped.x).toBeCloseTo(clamped.x, 6)
    // Long enough to cover a real frame even on a slow display.
    expect(MAX_STEP).toBeGreaterThanOrEqual(1 / 30)
    expect(MAX_STEP).toBeLessThanOrEqual(0.1)
  })

  it('ignores a step that went backwards', () => {
    const f = fragment({ vx: 500 })
    expect(advance([f], -1, INERTIAL)).toEqual([f])
    expect(f.x).toBe(100)
    expect(f.vx).toBe(500)
  })

  it('has a world a fragment can actually clear the screen in', () => {
    expect(SMASH_WORLD.gravity).toBeGreaterThan(0)
    expect(SMASH_WORLD.drag).toBeGreaterThan(0)
    expect(SMASH_WORLD.fade).toBeGreaterThan(0)
    // Debris lingers for a second or two — long enough to watch it land.
    expect(1 / SMASH_WORLD.fade).toBeGreaterThan(1)
    expect(1 / SMASH_WORLD.fade).toBeLessThan(6)
  })
})

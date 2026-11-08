import { describe, expect, it } from 'vitest'
import { MAX_STEP, SMASH_WORLD, advance } from './physics'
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

const FLOOR = 800
const WIDTH = 1200
const BOUNDS = { width: WIDTH, height: FLOOR }
// The real thing, plus worlds with one force each so a test can pin an exact
// number instead of a direction.
const WORLD: World = { ...SMASH_WORLD, ...BOUNDS }
const INERTIAL: World = {
  gravity: 0,
  drag: 0,
  bounce: 0,
  grip: 1,
  friction: 0,
  restSpeed: 0,
  ...BOUNDS,
}
const DRAGGY: World = { ...INERTIAL, drag: 0.9 }
const FALLING: World = { ...INERTIAL, gravity: SMASH_WORLD.gravity }
// Every step below is inside the clamp, so the clamp is only ever the subject
// of the test that names it.
const STEP = MAX_STEP

// Runs the simulation until nothing is moving, the way the stage's frame loop
// does, and reports what it took.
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
  it('pulls fragments down', () => {
    const f = fragment()
    advance([f], STEP, FALLING)
    expect(f.vy).toBeCloseTo(SMASH_WORLD.gravity * STEP, 6)
    expect(f.y).toBeGreaterThan(100)
  })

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

  it('reports everything still in the air as moving', () => {
    const a = fragment({ x: 100 })
    const b = fragment({ x: 300 })
    const { moving, settled } = advance([a, b], STEP, WORLD)
    expect(moving).toEqual([a, b])
    expect(settled).toEqual([])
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
    expect(advance([f], -1, INERTIAL)).toEqual({ moving: [f], settled: [] })
    expect(f.x).toBe(600)
    expect(f.vx).toBe(500)
  })
})

// The point of VEN-1073: broken glass stays on the floor, so it can be
// broken again. Nothing fades, and nothing may leave the picture.
describe('the debris never leaves the picture', () => {
  it('settles a fragment on the floor rather than letting it fall through', () => {
    const f = fragment({ y: FLOOR - 50, vy: 600 })
    const { settled, moving } = runToRest([f])
    expect(settled).toEqual([f])
    expect(moving).toEqual([])
    // Resting on the floor, not halfway through it.
    expect(f.y).toBeCloseTo(FLOOR - f.sh / 2, 6)
    expect(f.vx).toBe(0)
    expect(f.vy).toBe(0)
    expect(f.spin).toBe(0)
  })

  it('bounces before it settles, like something brittle', () => {
    const f = fragment({ y: FLOOR - 50, vy: 900 })
    const floor = FLOOR - f.sh / 2
    let moving = [f]
    let bounced = false
    for (let i = 0; i < 400 && moving.length > 0; i++) {
      moving = advance(moving, 1 / 60, WORLD).moving
      // Off the floor again under its own steam, having been on it.
      if (f.y < floor - 1 && f.vy < 0) bounced = true
    }
    expect(bounced).toBe(true)
    // And it is out of the simulation by the end, not still bouncing.
    expect(moving).toEqual([])
  })

  it('settles within a second or two, not eventually', () => {
    const thrown = Array.from({ length: 24 }, (_, i) =>
      fragment({
        x: 400 + i * 10,
        y: 300,
        vx: (i % 5) * 300 - 600,
        vy: -400 - i * 20,
        spin: 12,
      }),
    )
    const { settled, moving, seconds } = runToRest(thrown)
    expect(moving).toEqual([])
    expect(settled).toHaveLength(thrown.length)
    expect(seconds).toBeLessThan(4)
  })

  // Debris thrown hard sideways has to come back, or a click near an edge
  // quietly deletes the pixels it took off the page.
  it('keeps a hard sideways throw inside the frame', () => {
    const left = fragment({ x: 40, vx: -4000 })
    const right = fragment({ x: WIDTH - 40, vx: 4000 })
    const { settled } = runToRest([left, right])
    expect(settled).toHaveLength(2)
    for (const f of [left, right]) {
      expect(f.x).toBeGreaterThanOrEqual(f.sw / 2)
      expect(f.x).toBeLessThanOrEqual(WIDTH - f.sw / 2)
      expect(f.y).toBeLessThanOrEqual(FLOOR)
    }
  })

  // Glass that hits the ground stops near where it hit it. Without a loss
  // per contact — rather than only the per-second scrape, which barely
  // applies between hops — a shard skates the length of the floor and every
  // piece on screen ends up heaped against one wall, which is neither where
  // it was thrown nor anywhere a later click would look for it.
  it('stops a shard near where it lands instead of skating to the wall', () => {
    // Its own flight is allowed to carry it anywhere; the slide afterwards
    // is what used to run to the wall, so that is what is measured.
    for (const step of [1 / 144, 1 / 60, MAX_STEP]) {
      const f = fragment({ x: 200, y: 300, vx: 1100, vy: -200, spin: 10 })
      const floor = FLOOR - f.sh / 2
      let moving = [f]
      let touchdown: number | null = null
      let frames = 0
      while (moving.length > 0 && frames < 2000) {
        moving = advance(moving, step, WORLD).moving
        if (touchdown === null && f.y >= floor) touchdown = f.x
        frames++
      }
      const at = `${Math.round(1 / step)}Hz`
      expect(touchdown, at).not.toBeNull()
      expect(f.x - touchdown!, `slide at ${at}`).toBeLessThan(200)
      // And it stopped where it stopped, not against the wall.
      expect(f.x, at).toBeLessThan(WIDTH - f.sw / 2 - 1)
    }
  })

  // The same thing seen from the stage's side: one burst has to leave the
  // floor covered, not swept into the corners.
  it('leaves a burst spread across the floor, not piled at the edges', () => {
    const burst = Array.from({ length: 120 }, (_, i) =>
      fragment({
        x: 600,
        y: 400,
        // A fan, the way a smash throws them.
        vx: Math.cos((i / 120) * Math.PI * 2) * 900,
        vy: Math.sin((i / 120) * Math.PI * 2) * 900 - 400,
        spin: 10,
      }),
    )
    const { settled } = runToRest(burst)
    expect(settled).toHaveLength(burst.length)
    const atEdges = settled.filter(
      (f) => f.x < 120 || f.x > WIDTH - 120,
    ).length
    expect(atEdges / settled.length).toBeLessThan(0.5)
  })

  it('comes to rest at any frame rate', () => {
    for (const step of [1 / 144, 1 / 60, 1 / 30, MAX_STEP]) {
      const f = fragment({ y: 200, vy: 500, vx: 300 })
      const { moving, settled } = runToRest([f], WORLD, step)
      expect(moving, `settles at ${Math.round(1 / step)}Hz`).toEqual([])
      expect(settled).toEqual([f])
    }
  })

  it('leaves a settled fragment out of the moving list for good', () => {
    const f = fragment({ y: FLOOR, vy: 10 })
    const first = advance([f], 1 / 60, WORLD)
    expect(first.settled).toEqual([f])
    expect(first.moving).toEqual([])
    // The stage hands over only what is still moving, so an empty step is
    // the last word on it.
    expect(advance(first.moving, 1 / 60, WORLD)).toEqual({
      moving: [],
      settled: [],
    })
  })

  it('has a world debris can actually arc and land in', () => {
    expect(SMASH_WORLD.gravity).toBeGreaterThan(0)
    expect(SMASH_WORLD.drag).toBeGreaterThan(0)
    // Brittle, not rubbery: most of the speed into the floor stays there.
    expect(SMASH_WORLD.bounce).toBeGreaterThan(0)
    expect(SMASH_WORLD.bounce).toBeLessThan(0.5)
    expect(SMASH_WORLD.friction).toBeGreaterThan(0)
    expect(SMASH_WORLD.restSpeed).toBeGreaterThan(0)
    // Most of the sideways speed stays in the floor as well, or the debris
    // slides away from where it broke.
    expect(SMASH_WORLD.grip).toBeGreaterThan(0)
    expect(SMASH_WORLD.grip).toBeLessThan(0.5)
  })
})

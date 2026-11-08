import type { Fragment } from './fragments'

// Where the debris goes, and where it stops.
//
// Nothing fades and nothing leaves the picture (VEN-1073): the walls and the
// floor are solid, so every shard a click throws ends up lying somewhere a
// later click can break it again.
//
// Bar one corner of it. See halfExtent: a shard rests on its own inradius
// rather than its corner, so one that happens to settle at a tumbled angle
// against the very bottom of the picture has a corner clipped by a few
// pixels. That is the cheaper half of the trade — measuring to the corner
// instead leaves every shard on screen hovering slightly above whatever it
// is resting on, which is visible everywhere rather than nowhere.

export interface World {
  // CSS pixels per second squared.
  gravity: number
  // Air resistance, as a decay rate per second.
  drag: number
  // How much of the speed into a surface comes back out of it.
  bounce: number
  // How much sideways speed survives one contact with the ground. Per
  // contact rather than per second, because a bouncing shard is airborne for
  // most of its own landing and the scrape below hardly gets at it: without
  // this, debris skates the length of the floor and the whole screen's worth
  // ends up heaped against a wall.
  grip: number
  // Ground friction, as a decay rate per second, applied only while a shard
  // is touching down.
  friction: number
  // Below this a shard on the ground has stopped for good.
  restSpeed: number
  // The picture the debris is trapped in.
  width: number
  height: number
}

// Everything but the bounds, which only the renderer knows.
export const SMASH_WORLD: Omit<World, 'width' | 'height'> = {
  gravity: 2600,
  drag: 0.9,
  bounce: 0.34,
  grip: 0.3,
  friction: 3.2,
  restSpeed: 24,
}

// The longest step the simulation will integrate at once. A backgrounded tab
// gets no animation frames, and the first one after it returns reports the
// entire gap — minutes, sometimes — which would carry every fragment off
// screen in one jump. Well past any real frame at 20Hz and up.
export const MAX_STEP = 1 / 20

export interface Advanced {
  // Still in the air, for the next frame.
  moving: Array<Fragment>
  // Came to rest during this step. Handed over once, because the renderer
  // paints these into the debris layer rather than drawing them every frame.
  settled: Array<Fragment>
}

// How far down a shard's own centre sits from the surface it rests on. The
// inradius rather than the corner, so a tumbled shard sits on the floor
// instead of hovering above it on an invisible circle.
function halfExtent(f: Fragment): number {
  return Math.min(f.sw, f.sh) / 2
}

// Mutates in place and sorts the fragments it was given into the ones still
// moving and the ones that have stopped. In place because this runs once per
// animation frame over every live fragment, and rebuilding a few hundred
// objects 60 times a second to avoid it buys nothing.
export function advance(
  fragments: Array<Fragment>,
  dt: number,
  world: World,
): Advanced {
  // A clock that went backwards (or a first frame with no previous one)
  // changes nothing at all.
  if (!(dt > 0)) return { moving: fragments, settled: [] }
  const step = Math.min(dt, MAX_STEP)
  // Exponential decay rather than a per-frame multiplier, so the result
  // depends on elapsed time and not on the display's refresh rate.
  const kept = Math.exp(-world.drag * step)
  const gripped = Math.exp(-world.friction * step)
  // The slowest fall a single step can produce. A shard settling on the floor
  // is picked up by gravity again before every contact, so a rest threshold
  // that ignored this would be chased by that re-acceleration forever and
  // nothing would ever stop — at any frame rate.
  const stopping = world.restSpeed + world.gravity * step
  const moving: Array<Fragment> = []
  const settled: Array<Fragment> = []

  for (const f of fragments) {
    f.vy += world.gravity * step
    f.vx *= kept
    f.vy *= kept
    f.x += f.vx * step
    f.y += f.vy * step
    f.rot += f.spin * step

    const half = halfExtent(f)
    // The walls, so a hard sideways throw comes back into the picture rather
    // than taking those pixels out of it for good. Clamped against each other
    // for a viewport narrower than the shard, where both edges apply at once.
    const right = Math.max(half, world.width - half)
    if (f.x < half) {
      f.x = half
      f.vx = Math.abs(f.vx) * world.bounce
    } else if (f.x > right) {
      f.x = right
      f.vx = -Math.abs(f.vx) * world.bounce
    }

    // Nothing above the top: gravity brings it back on its own, and clipping
    // there would rob the burst of its arc.
    const floor = Math.max(half, world.height - half)
    if (f.y >= floor) {
      f.y = floor
      // A real impact, as opposed to gravity's per-step nudge at a shard
      // already lying there: most of the sideways speed is left in the floor
      // along with most of the downward speed, which is what stops a shard
      // near where it landed. Gated on the same threshold as rest below,
      // because gravity alone cannot cross it in one step — without that the
      // grip would be charged once per frame and how far a shard slid would
      // depend on the display's refresh rate.
      if (f.vy > stopping) {
        f.vx *= world.grip
        f.spin *= world.grip
      }
      if (f.vy > 0) f.vy = -f.vy * world.bounce
      // Scraping along the ground, which is what brings a shard that has
      // stopped bouncing to a halt.
      f.vx *= gripped
      f.spin *= gripped
      if (Math.abs(f.vy) <= stopping && Math.abs(f.vx) < world.restSpeed) {
        f.vx = 0
        f.vy = 0
        f.spin = 0
        settled.push(f)
        continue
      }
    }
    moving.push(f)
  }

  return { moving, settled }
}

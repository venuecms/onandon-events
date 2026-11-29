import type { Fragment } from './fragments'

// No gravity and solid edges: debris stops where it broke so a later click can
// break it again. Edge contact uses the inradius, so a tumbled corner may clip.

export interface World {
  // Per-second decay; a shard thrown at v travels v / drag pixels.
  drag: number
  bounce: number
  restSpeed: number
  // Separate from restSpeed so a shard that stopped drifting finishes turning.
  restSpin: number
  width: number
  height: number
}

export const SMASH_WORLD: Omit<World, 'width' | 'height'> = {
  drag: 4.2,
  bounce: 0.3,
  restSpeed: 18,
  restSpin: 1.2,
}

// A backgrounded tab's first frame reports the whole gap; integrating it would
// throw every fragment off screen.
export const MAX_STEP = 1 / 20

export interface Advanced {
  moving: Array<Fragment>
  // Reported once: the renderer paints these into the debris layer.
  settled: Array<Fragment>
}

function halfExtent(f: Fragment): number {
  return Math.min(f.sw, f.sh) / 2
}

// Mutates in place: this runs every frame over every live fragment.
export function advance(
  fragments: Array<Fragment>,
  dt: number,
  world: World,
): Advanced {
  if (!(dt > 0)) return { moving: fragments, settled: [] }
  const step = Math.min(dt, MAX_STEP)
  // Decays by elapsed time so the result doesn't depend on refresh rate.
  const kept = Math.exp(-world.drag * step)
  // Exact integral of the decay rather than speed × step, so the landing spot is
  // the same at any frame rate.
  const travel = world.drag > 0 ? (1 - kept) / world.drag : step
  const moving: Array<Fragment> = []
  const settled: Array<Fragment> = []

  for (const f of fragments) {
    f.x += f.vx * travel
    f.y += f.vy * travel
    f.rot += f.spin * travel
    f.vx *= kept
    f.vy *= kept
    f.spin *= kept

    // Clamped pairwise for a viewport smaller than the shard.
    const half = halfExtent(f)
    const right = Math.max(half, world.width - half)
    if (f.x < half) {
      f.x = half
      f.vx = Math.abs(f.vx) * world.bounce
    } else if (f.x > right) {
      f.x = right
      f.vx = -Math.abs(f.vx) * world.bounce
    }
    const bottom = Math.max(half, world.height - half)
    if (f.y < half) {
      f.y = half
      f.vy = Math.abs(f.vy) * world.bounce
    } else if (f.y > bottom) {
      f.y = bottom
      f.vy = -Math.abs(f.vy) * world.bounce
    }

    if (
      Math.hypot(f.vx, f.vy) < world.restSpeed &&
      Math.abs(f.spin) < world.restSpin
    ) {
      f.vx = 0
      f.vy = 0
      f.spin = 0
      settled.push(f)
      continue
    }
    moving.push(f)
  }

  return { moving, settled }
}

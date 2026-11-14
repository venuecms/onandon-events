import type { Fragment } from './fragments'

// Where the debris goes, and where it stops.
//
// Glass that breaks in place (VEN-1073): a click knocks the pieces apart and
// the air brings them to a halt a few dozen pixels later, so the mess is left
// where the smash happened. Nothing falls — there is no gravity in here and no
// floor for it to pull debris onto — because a window that drains to a heap
// along its bottom edge can only be messed up once, and the point of the mode
// is to work the whole page over.
//
// Nothing fades either, and nothing leaves the picture: the edges are solid,
// so every shard a click throws ends up lying somewhere a later click can
// break it again.
//
// Bar one corner of it. See halfExtent: a shard held against an edge is held
// by its own inradius rather than its corner, so one that happens to stop at
// a tumbled angle against the very edge of the picture has a corner clipped by
// a few pixels. That is the cheaper half of the trade — measuring to the
// corner instead would hold every shard a shard's width clear of the edge, and
// shove the outermost of the pixels a click cuts inward as it threw them.

export interface World {
  // Air resistance, as a decay rate per second. The only thing slowing a
  // shard down, so it is also what sets how far one travels: a piece thrown
  // at v covers v / drag pixels before it comes to a stop.
  drag: number
  // How much of the speed into an edge of the picture comes back out of it.
  bounce: number
  // Below this a shard has stopped moving for good.
  restSpeed: number
  // And below this it has stopped turning. Separate from the speed above
  // because the two run out at their own rates: without it, a shard that has
  // drifted to a halt still mid-tumble has its rotation cut off dead.
  restSpin: number
  // The picture the debris is trapped in.
  width: number
  height: number
}

// Everything but the bounds, which only the renderer knows.
export const SMASH_WORLD: Omit<World, 'width' | 'height'> = {
  // Against SMASH_FORCE, a shard travels somewhere between a few pixels and
  // about a hundred before it stops — clearly broken apart, still well inside
  // the radius of the click that broke it.
  drag: 4.2,
  bounce: 0.3,
  restSpeed: 18,
  restSpin: 1.2,
}

// The longest step the simulation will integrate at once. A backgrounded tab
// gets no animation frames, and the first one after it returns reports the
// entire gap — minutes, sometimes — which would carry every fragment off
// screen in one jump. Well past any real frame at 20Hz and up.
export const MAX_STEP = 1 / 20

export interface Advanced {
  // Still moving, for the next frame.
  moving: Array<Fragment>
  // Came to rest during this step. Handed over once, because the renderer
  // paints these into the debris layer rather than drawing them every frame.
  settled: Array<Fragment>
}

// How far a shard's own centre may come to the edge of the picture. The
// inradius rather than the corner; see the note at the top.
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
  // depends on elapsed time and not on the display's refresh rate. With
  // nothing accelerating a shard, this alone is the whole of its flight: it
  // slows smoothly, stops, and is handed over.
  const kept = Math.exp(-world.drag * step)
  // How far this step carries a shard, per unit of the speed it started the
  // step with. The exact integral of that decay rather than speed × step:
  // with drag the only force in here a shard's whole path is a closed form,
  // so taking it in 60 pieces or in 144 puts it in the same place — where
  // speed × step would overshoot by half a step's worth of drag each frame
  // and leave the debris further out on a slower display. A shard that
  // reaches an edge is the exception, since the clamp below fires wherever
  // the step happened to land it; being held against an edge at all is rare
  // enough that measuring that contact exactly is not worth the arithmetic.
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

    // The edges, so a shard thrown at one comes back off it rather than
    // taking those pixels out of the picture for good. Each pair is clamped
    // against the other for a viewport smaller than the shard, where both
    // edges apply at once.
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

import type { Fragment } from './fragments'

export interface World {
  // CSS pixels per second squared.
  gravity: number
  // Air resistance, as a decay rate per second.
  drag: number
  // Life lost per second; 1/fade is how long a fragment lasts.
  fade: number
  // Where the floor is. Fragments well below it are gone.
  height: number
}

// Everything but the floor, which only the renderer knows.
export const SMASH_WORLD: Omit<World, 'height'> = {
  gravity: 2600,
  drag: 0.9,
  fade: 0.4,
}

// The longest step the simulation will integrate at once. A backgrounded tab
// gets no animation frames, and the first one after it returns reports the
// entire gap — minutes, sometimes — which would carry every fragment off
// screen in one jump. Well past any real frame at 20Hz and up.
export const MAX_STEP = 1 / 20

// Mutates in place and returns the fragments still worth drawing. In place
// because this runs once per animation frame over every live fragment, and
// rebuilding a few hundred objects 60 times a second to avoid it buys nothing.
export function advance(
  fragments: Array<Fragment>,
  dt: number,
  world: World,
): Array<Fragment> {
  // A clock that went backwards (or a first frame with no previous one)
  // advances nothing, but still drops anything already spent.
  if (!(dt > 0)) return fragments.filter((f) => f.life > 0)
  const step = Math.min(dt, MAX_STEP)
  // Exponential decay rather than a per-frame multiplier, so the result
  // depends on elapsed time and not on the display's refresh rate.
  const kept = Math.exp(-world.drag * step)
  const alive: Array<Fragment> = []

  for (const f of fragments) {
    f.vy += world.gravity * step
    f.vx *= kept
    f.vy *= kept
    f.x += f.vx * step
    f.y += f.vy * step
    f.rot += f.spin * step
    f.life -= world.fade * step
    // The margin keeps a fragment whose centre has only just crossed the
    // bottom edge, since half of it is still on screen.
    if (f.life > 0 && f.y < world.height + 200) alive.push(f)
  }

  return alive
}

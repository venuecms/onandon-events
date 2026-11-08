// Cutting the screenshot up. A click picks a square of the captured page,
// slices it into a grid, and throws every tile outward — the pixels that were
// under the cursor are what fly away, which is the whole point of the mode.
//
// One coordinate space throughout: CSS pixels of the page as it looked when
// the screenshot was taken. The renderer multiplies the source rect by the
// capture's device-pixel scale on its way into drawImage, and nothing else in
// here needs to know the screenshot's real resolution.
//
// Nothing in here fades, and nothing travels far: debris comes to rest near
// where it was broken and stays there (VEN-1073), and a shard already lying on
// the page is itself breakable — splitShard below is the second hit, and the
// one after that.

export interface Fragment {
  // The piece of the screenshot this fragment shows, in capture CSS pixels.
  sx: number
  sy: number
  sw: number
  sh: number
  // Where its centre is now.
  x: number
  y: number
  vx: number
  vy: number
  rot: number
  // Radians per second.
  spin: number
}

export interface ShatterOptions {
  impactX: number
  impactY: number
  // Half-width of the square that comes apart.
  radius: number
  // Tiles per side.
  grid: number
  // The screenshot's bounds, so a click near an edge can't cut from outside it.
  width: number
  height: number
  force?: number
  // Whether the page is still whole at a point. Tiles over ground that has
  // already come off are skipped: those pixels are debris now, and cutting
  // them a second time would throw a copy of scenery that has already gone.
  intact?: (x: number, y: number) => boolean
  random?: () => number
}

export const SMASH_RADIUS = 170
// Tiles per side. Grit rather than tiles (VEN-1073): at the radius above,
// each first cut is a shard about 24px across.
export const SMASH_GRID = 14
// A shove rather than a blast (VEN-1073). Against the drag in physics.ts this
// carries a shard somewhere between a few pixels and about a hundred, so the
// glass visibly comes apart and spreads and then it is lying there, no
// further out than a fifth past the radius of the click that broke it — a
// shard at the rim is thrown the softest. Nothing is thrown clear of its own
// mess, which is the whole of the mode: a page gets worked over in place.
export const SMASH_FORCE = 380
// Radians per second, at most. Against the same drag a shard turns about two
// radians over its whole drift: a tumble, not a propeller.
const MAX_SPIN = 9
// Cuts per side when a shard that is already debris is hit again.
export const RESPLIT = 2
// A shard this small is dust. Hitting it scatters it rather than cutting it
// into pieces too small to see, which is also what stops a shard being
// halved forever by someone clicking the same spot.
export const MIN_SHARD = 5

// How far a piece's direction may stray from straight outward, in radians
// either side of it.
//
// A pane breaks away from whatever hit it, so a cut taken off the page goes
// very nearly straight out — just enough scatter that the burst is grit and
// not a diagram. Loose glass does not behave that way: hitting a pile of it
// squirts pieces everywhere, some of them back under the cursor.
//
// A half turn either way, which is to say any direction at all. The absence
// of a bias is the point of that number rather than the width of the arc: any
// outward lean, however slight, moves a shard outward every single time it is
// hit, and that accumulates. At an arc of 2.2 the same spot marched from 854
// shards in reach to none in twenty-odd hits, after which clicking there made
// no sound and changed no pixel. Unbiased, the glass wanders instead.
//
// Wandering thins a hammered spot too, only slowly, and it is worth being
// exact about why. A click re-breaks what is within SMASH_RADIUS of it while
// its own burst comes to rest a fifth further out than that, so the ring
// between the two is a one-way door: a shard that drifts through it is still
// on screen, still visible, and out of that click's reach for good. The very
// same pixel clicked some eighty times runs the disc dry — four times the
// patience the biased version asked for, and a few pixels of mouse movement
// doubles it again. Clicks near each other resupply each other, so working a
// page over does not thin it; only standing perfectly still does.
const CUT_SPRAY = 0.35
const PILE_SPRAY = Math.PI

// The velocity a piece leaves an impact with: outward, harder the nearer it
// sat to the middle, and off true by up to `spray`. Outward and nothing else
// — the burst used to be kicked upward as well so that it arced before
// gravity took it, and with no gravity left that bias would just drift the
// whole mess up the page.
function thrownFrom(
  x: number,
  y: number,
  impactX: number,
  impactY: number,
  radius: number,
  force: number,
  spray: number,
  random: () => number,
): { vx: number; vy: number; spin: number } {
  const dx = x - impactX
  const dy = y - impactY
  const dist = Math.hypot(dx, dy)
  // Nearest the cursor is hardest hit; past the rim it tails off to a shove
  // rather than stopping dead, so the edge of the hole still moves.
  const falloff = Math.min(1, Math.max(0.3, 1 - dist / (radius * 1.5)))
  const speed = force * falloff * (0.5 + random() * 0.7)
  // A piece centred exactly on the cursor has no outward direction to take;
  // any direction will do.
  const outward = dist < 1e-6 ? random() * Math.PI * 2 : Math.atan2(dy, dx)
  const angle = outward + (random() - 0.5) * 2 * spray
  return {
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    // Never zero: a shard that holds its angle reads as a sliding tile
    // rather than a piece of debris.
    spin: (random() - 0.5) * 2 * MAX_SPIN || MAX_SPIN,
  }
}

export function shatter({
  impactX,
  impactY,
  radius,
  grid,
  width,
  height,
  force = SMASH_FORCE,
  intact,
  random = Math.random,
}: ShatterOptions): Array<Fragment> {
  const left = Math.max(0, impactX - radius)
  const right = Math.min(width, impactX + radius)
  const top = Math.max(0, impactY - radius)
  const bottom = Math.min(height, impactY + radius)
  // The click landed off the screenshot: nothing there to break.
  if (right <= left || bottom <= top) return []

  const spanX = (right - left) / grid
  const spanY = (bottom - top) / grid
  const fragments: Array<Fragment> = []

  for (let col = 0; col < grid; col++) {
    for (let row = 0; row < grid; row++) {
      // From boundary to boundary rather than origin-plus-width, so adjacent
      // tiles share an edge exactly and the grid has no seams in it.
      const sx = left + spanX * col
      const sy = top + spanY * row
      const sw = left + spanX * (col + 1) - sx
      const sh = top + spanY * (row + 1) - sy
      const x = sx + sw / 2
      const y = sy + sh / 2
      // Round, like the hole that gets erased in its place. A square's
      // corners reach half again as far out as its sides do, and the hole
      // never reaches them — so a corner tile's pixels used to fly away and
      // stay on the page both, and the damage mask made that permanent.
      if (Math.hypot(x - impactX, y - impactY) > radius) continue
      // Already broken ground. Asked per tile rather than per click, so a
      // click half over a hole still cuts the half that is whole.
      if (intact && !intact(x, y)) continue

      fragments.push({
        sx,
        sy,
        sw,
        sh,
        x,
        y,
        ...thrownFrom(x, y, impactX, impactY, radius, force, CUT_SPRAY, random),
        rot: 0,
      })
    }
  }

  return fragments
}

export interface SplitOptions {
  impactX: number
  impactY: number
  radius: number
  force?: number
  random?: () => number
}

// Breaking a shard that is already debris. The pieces carry the pixels their
// parent was showing and start under them — the parent has been spinning
// since it was cut, so its own rotation is what places them — which is what
// makes a second hit read as the glass already lying there coming apart
// rather than as new debris appearing over it.
//
// Thrown with far more scatter than a cut off the page; see PILE_SPRAY.
export function splitShard(
  shard: Fragment,
  {
    impactX,
    impactY,
    radius,
    force = SMASH_FORCE,
    random = Math.random,
  }: SplitOptions,
): Array<Fragment> {
  // Dust is thrown whole; see MIN_SHARD.
  const cuts = Math.min(shard.sw, shard.sh) / RESPLIT >= MIN_SHARD ? RESPLIT : 1
  const sw = shard.sw / cuts
  const sh = shard.sh / cuts
  const cos = Math.cos(shard.rot)
  const sin = Math.sin(shard.rot)
  const pieces: Array<Fragment> = []

  for (let col = 0; col < cuts; col++) {
    for (let row = 0; row < cuts; row++) {
      // This piece's centre relative to its parent's, in the parent's own
      // frame, rotated into the page's.
      const ox = (col + 0.5) * sw - shard.sw / 2
      const oy = (row + 0.5) * sh - shard.sh / 2
      const x = shard.x + ox * cos - oy * sin
      const y = shard.y + ox * sin + oy * cos
      pieces.push({
        sx: shard.sx + sw * col,
        sy: shard.sy + sh * row,
        sw,
        sh,
        x,
        y,
        ...thrownFrom(
          x,
          y,
          impactX,
          impactY,
          radius,
          force,
          PILE_SPRAY,
          random,
        ),
        rot: shard.rot,
      })
    }
  }

  return pieces
}

// Which shards a click reaches and which it leaves alone. Both halves are
// returned because the caller needs both: one list is replaced by the pieces
// it comes apart into, the other stays exactly where it was.
export function shardsInRange(
  shards: Array<Fragment>,
  impactX: number,
  impactY: number,
  radius: number,
): { hit: Array<Fragment>; missed: Array<Fragment> } {
  const hit: Array<Fragment> = []
  const missed: Array<Fragment> = []
  for (const shard of shards) {
    const close = Math.hypot(shard.x - impactX, shard.y - impactY) <= radius
    ;(close ? hit : missed).push(shard)
  }
  return { hit, missed }
}

// How far a shard's pixels can reach from its centre, whatever its rotation.
// The renderer and the debris layer both need it to know what a shard covers.
export function shardReach(shard: Fragment): number {
  return Math.hypot(shard.sw, shard.sh) / 2
}

// How far out the hole's corners wander, as a multiple of the smash radius it
// is given, and how many of them there are.
//
// The floor of that range is load-bearing: nothing the hole stands in for may
// fall outside it, or those pixels fly away and stay on the page at the same
// time. HOLE_MIN has to cover a shard at the rim of the cut — the far side of
// a tile whose centre sits on the radius, 1.101 × it — even where the ring's
// straight edges cut the corner between two points, and even where the wobble
// below has left the widest gap it can between them. See the test that pins
// the three of them against each other.
//
// Which also means the hole is always bigger than the glass it accounts for,
// and since the damage mask records the hole, the page comes off faster than
// it turns into debris. That ratio is what the points and the narrow spread
// are for: a hole is 1.4× the area of its own shards here, where at 15 points
// and a spread of 0.24 it was 1.7×. Raggedness is worth something, but it is
// not worth a third of the page going missing without becoming glass.
export const HOLE_POINTS = 22
export const HOLE_MIN = 1.15
export const HOLE_SPREAD = 0.06
// How far round each point may wander from its even spacing, as a fraction of
// the gap between them. Widens the biggest gap two neighbours can leave to
// (1 + HOLE_WOBBLE) of that spacing, which is what sets the inradius above.
export const HOLE_WOBBLE = 0.4

// The hole left behind, as a ring of points to erase from the visible
// screenshot. Ragged rather than round so the damage looks broken instead of
// hole-punched, and always wider than the fragments it replaces so no ghost
// of them is left at the rim.
export function crackPolygon(
  cx: number,
  cy: number,
  radius: number,
  points: number = HOLE_POINTS,
  random: () => number = Math.random,
): Array<[number, number]> {
  const step = (Math.PI * 2) / points
  const ring: Array<[number, number]> = []
  for (let i = 0; i < points; i++) {
    // Centred on the -PI..PI range the renderer's atan2 reports, so the ring
    // is monotonic in angle and never crosses itself.
    const angle =
      -Math.PI + (i + 0.5) * step + (random() - 0.5) * step * HOLE_WOBBLE
    const r = radius * (HOLE_MIN + random() * HOLE_SPREAD)
    ring.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r])
  }
  return ring
}

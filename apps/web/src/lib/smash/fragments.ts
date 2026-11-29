// All coordinates are capture CSS pixels; only the renderer applies the
// device-pixel scale.

export interface Fragment {
  sx: number
  sy: number
  sw: number
  sh: number
  x: number
  y: number
  vx: number
  vy: number
  rot: number
  spin: number
}

export interface ShatterOptions {
  impactX: number
  impactY: number
  radius: number
  grid: number
  width: number
  height: number
  force?: number
  // Tiles over already-broken ground are skipped, or debris is thrown twice.
  intact?: (x: number, y: number) => boolean
  random?: () => number
}

export const SMASH_RADIUS = 170
export const SMASH_GRID = 14
// With physics.ts's drag, a burst must stay within a fifth past the radius.
export const SMASH_FORCE = 380
const MAX_SPIN = 9
export const RESPLIT = 2
// Below this a shard scatters whole rather than being cut further.
export const MIN_SHARD = 5

// Scatter in radians either side of straight outward. Debris must have no
// outward bias, or repeated hits march a spot's glass out of reach.
const CUT_SPRAY = 0.35
const PILE_SPRAY = Math.PI

// Outward only, harder nearer the centre.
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
  const falloff = Math.min(1, Math.max(0.3, 1 - dist / (radius * 1.5)))
  const speed = force * falloff * (0.5 + random() * 0.7)
  const outward = dist < 1e-6 ? random() * Math.PI * 2 : Math.atan2(dy, dx)
  const angle = outward + (random() - 0.5) * 2 * spray
  return {
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    // Never zero: a shard that holds its angle reads as a sliding tile.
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
  if (right <= left || bottom <= top) return []

  const spanX = (right - left) / grid
  const spanY = (bottom - top) / grid
  const fragments: Array<Fragment> = []

  for (let col = 0; col < grid; col++) {
    for (let row = 0; row < grid; row++) {
      // Boundary to boundary so adjacent tiles share an edge exactly.
      const sx = left + spanX * col
      const sy = top + spanY * row
      const sw = left + spanX * (col + 1) - sx
      const sh = top + spanY * (row + 1) - sy
      const x = sx + sw / 2
      const y = sy + sh / 2
      // Round, matching the erased hole, or corner tiles both fly and stay.
      if (Math.hypot(x - impactX, y - impactY) > radius) continue
      // Per tile, so a click half over a hole still cuts the whole half.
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

// Pieces start under the parent's pixels, placed by its current rotation.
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
  const cuts = Math.min(shard.sw, shard.sh) / RESPLIT >= MIN_SHARD ? RESPLIT : 1
  const sw = shard.sw / cuts
  const sh = shard.sh / cuts
  const cos = Math.cos(shard.rot)
  const sin = Math.sin(shard.rot)
  const pieces: Array<Fragment> = []

  for (let col = 0; col < cuts; col++) {
    for (let row = 0; row < cuts; row++) {
      // Offset in the parent's frame, rotated into the page's.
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

export function shardReach(shard: Fragment): number {
  return Math.hypot(shard.sw, shard.sh) / 2
}

// HOLE_MIN must cover a rim tile's far edge (1.101 × radius) even across the
// widest gap the wobble allows; a test pins the three together.
export const HOLE_POINTS = 22
export const HOLE_MIN = 1.15
export const HOLE_SPREAD = 0.06
// Fraction of the even spacing; bounds the widest gap, and so HOLE_MIN.
export const HOLE_WOBBLE = 0.4

// Always wider than the fragments it replaces so no ghost is left at the rim.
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
    // Centred on atan2's -PI..PI so the ring never crosses itself.
    const angle =
      -Math.PI + (i + 0.5) * step + (random() - 0.5) * step * HOLE_WOBBLE
    const r = radius * (HOLE_MIN + random() * HOLE_SPREAD)
    ring.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r])
  }
  return ring
}

// Cutting the screenshot up. A click picks a square of the captured page,
// slices it into a grid, and throws every tile outward — the pixels that were
// under the cursor are what fly away, which is the whole point of the mode.
//
// One coordinate space throughout: CSS pixels of the page as it looked when
// the screenshot was taken. The renderer multiplies the source rect by the
// capture's device-pixel scale on its way into drawImage, and nothing else in
// here needs to know the screenshot's real resolution.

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
  // 1 at the moment of the smash, 0 when it has faded out. Doubles as alpha.
  life: number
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
  random?: () => number
}

export const SMASH_RADIUS = 170
export const SMASH_GRID = 6
export const SMASH_FORCE = 950
// How much of the force goes straight up regardless of direction. Below the
// radial speed of the tiles at the rim, so the burst still reads as outward.
const LIFT = 0.42
const MAX_SPIN = 11

export function shatter({
  impactX,
  impactY,
  radius,
  grid,
  width,
  height,
  force = SMASH_FORCE,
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

      const dx = x - impactX
      const dy = y - impactY
      const dist = Math.hypot(dx, dy)
      // Nearest the cursor is hardest hit; past the rim it tails off to a
      // shove rather than stopping dead, so the edge of the hole still moves.
      const falloff = Math.min(1, Math.max(0.3, 1 - dist / (radius * 1.5)))
      const speed = force * falloff * (0.5 + random() * 0.7)
      // A tile centred exactly on the cursor has no outward direction to
      // take; any direction will do.
      const angle = dist < 1e-6 ? random() * Math.PI * 2 : Math.atan2(dy, dx)
      const ux = dist < 1e-6 ? Math.cos(angle) : dx / dist
      const uy = dist < 1e-6 ? Math.sin(angle) : dy / dist

      fragments.push({
        sx,
        sy,
        sw,
        sh,
        x,
        y,
        vx: ux * speed,
        vy: uy * speed - force * LIFT,
        rot: 0,
        // Never zero: a fragment that holds its angle reads as a sliding tile
        // rather than a piece of debris.
        spin: (random() - 0.5) * 2 * MAX_SPIN || MAX_SPIN,
        life: 1,
      })
    }
  }

  return fragments
}

// The hole left behind, as a ring of points to erase from the visible
// screenshot. Ragged rather than round so the damage looks broken instead of
// hole-punched, and a touch wider than the fragments it replaces so no
// one-pixel ghost of them is left at the rim.
export function crackPolygon(
  cx: number,
  cy: number,
  radius: number,
  points: number,
  random: () => number = Math.random,
): Array<[number, number]> {
  const step = (Math.PI * 2) / points
  const ring: Array<[number, number]> = []
  for (let i = 0; i < points; i++) {
    // Centred on the -PI..PI range the renderer's atan2 reports, so the ring
    // is monotonic in angle and never crosses itself.
    const angle = -Math.PI + (i + 0.5) * step + (random() - 0.5) * step * 0.6
    const r = radius * (0.78 + random() * 0.45)
    ring.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r])
  }
  return ring
}

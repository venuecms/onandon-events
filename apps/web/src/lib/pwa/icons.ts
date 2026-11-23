/**
 * The icons an installed copy of the app is represented by (VEN-1016).
 *
 * The app already had the Venue mark as an SVG favicon, and that is the one
 * thing a home screen cannot use: iOS ignores an SVG `apple-touch-icon`, and
 * a transparent icon composited over a wallpaper reads as rings floating on
 * a photo rather than as an app. So the installed icons are PNGs, opaque to
 * their edges, written by `pnpm --filter @onandon/web generate-pwa` from the
 * same path the favicon and the header mark are drawn with.
 *
 * This module stays pure — the manifest route imports it, and the rasteriser
 * it feeds (`scripts/icon-render.ts`) is a native module that has no
 * business in a serverless bundle.
 */

/** The app surface the icon is a tile of; `--background` in styles.css. */
export const ICON_BACKGROUND = '#fafafa'

/** The ink the rings are drawn in; `--ink-default` in styles.css. */
export const ICON_FOREGROUND = '#1c1c17'

/**
 * How much of a maskable icon is guaranteed to survive the mask.
 *
 * The spec promises only a centred circle of 80% of the icon's width; an
 * Android launcher is free to crop to a circle, a squircle or a teardrop
 * outside it. This bound is 0.8 because the mark is itself a circle: a
 * circle of diameter 0.8·W is exactly what fits in the safe circle.
 *
 * It is *not* the bound for a mark that fills its box. A square inscribed
 * in that circle has a side of 0.8/√2 ≈ 0.566 of the width, so artwork with
 * ink in its corners would need that instead and this check would wave it
 * through. Revisit it alongside any mark that is not round.
 */
export const MASKABLE_SAFE_FRACTION = 0.8

export interface AppIcon {
  /** Path under `public/`, which is also the URL it is served at. */
  src: string
  /** Square edge in pixels. */
  size: number
  /**
   * `any` is drawn as given — iOS and desktop round the corners themselves
   * and crop nothing. `maskable` is drawn to be cropped.
   */
  purpose: 'any' | 'maskable'
  /** The mark's diameter as a fraction of the icon's edge. */
  markFraction: number
}

/**
 * 192 and 512 are not a choice: Chrome requires both before it will offer to
 * install the app, and reports nothing when one is missing — the install
 * item simply never appears in the menu.
 *
 * The `any` pair is drawn at 0.72 because nothing will be cropped off it;
 * the maskable one has to sit inside the safe circle, and 0.6 leaves the
 * same optical margin an OS-drawn icon has.
 */
export const APP_ICONS: ReadonlyArray<AppIcon> = [
  { src: '/icon-192.png', size: 192, purpose: 'any', markFraction: 0.72 },
  { src: '/icon-512.png', size: 512, purpose: 'any', markFraction: 0.72 },
  {
    src: '/icon-maskable-512.png',
    size: 512,
    purpose: 'maskable',
    markFraction: 0.6,
  },
]

function requireIcon(purpose: AppIcon['purpose'], size: number): AppIcon {
  const icon = APP_ICONS.find(
    (candidate) => candidate.purpose === purpose && candidate.size === size,
  )
  if (!icon) {
    throw new Error(`APP_ICONS has no ${purpose} icon at ${size}px`)
  }
  return icon
}

/**
 * What iOS puts on the home screen.
 *
 * 192 rather than the 180 iOS draws at: it is the one icon Safari reads, a
 * downscale of 192 to 180 is invisible, and a fourth file whose only
 * difference is its size is a fourth file to keep in step with the artwork.
 *
 * Looked up rather than indexed. iOS crops nothing, so it must be an `any`
 * icon — handed the maskable one it would show the mark at the fraction
 * drawn to survive a crop that never happens, under a `sizes` that lies.
 * Reordering this list is not a reason for that to happen.
 */
export const APPLE_TOUCH_ICON: AppIcon = requireIcon('any', 192)

/** A box in the mark's own coordinate space. */
export interface MarkBox {
  x: number
  y: number
  width: number
  height: number
}

// Absolute move and absolute cubic, the two the artwork is drawn with, plus
// close — which takes no coordinates, so either case of it is the same
// thing. Anything else is refused rather than measured; see markBounds.
//
// The relative forms are refused for the same reason an arc is, and are the
// likelier accident of the two: an SVG optimiser re-exporting the mark turns
// `M100 100C…` into `m100 100c1 1 …` as a matter of course, and every
// coordinate after the first would then be a delta measured as a position.
// The icons would come out mis-scaled rather than broken, and re-rendering
// them through this same function would agree with itself.
// A Map rather than an object literal so a lookup is typed as possibly
// absent — which is the whole check.
const COORDINATES_PER_COMMAND = new Map<string, number>([
  ['M', 2],
  ['C', 6],
  ['Z', 0],
  ['z', 0],
])

/**
 * Where a cubic actually goes on one axis, as `[min, max]`.
 *
 * Its own ends, plus wherever its tangent turns — which is what separates
 * this from reading the four control values. A curve lies inside the hull
 * of its handles but need not touch it: `C0 10 10 10 10 0` peaks at 7.5,
 * not at the 10 its handles sit at. Measuring the hull would scale the mark
 * to a box bigger than the ink and leave it small and off-centre, and the
 * check that re-renders the icons would not see it, having gone through
 * here too.
 */
function cubicRange(p0: number, p1: number, p2: number, p3: number): number[] {
  const values = [p0, p3]
  // B'(t) = 0, written as at² + bt + c after dividing out the 3.
  const a = -p0 + 3 * p1 - 3 * p2 + p3
  const b = 2 * (p0 - 2 * p1 + p2)
  const c = p1 - p0
  const at = (t: number) => {
    if (!(t > 0 && t < 1)) return
    const u = 1 - t
    values.push(
      u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3,
    )
  }
  if (Math.abs(a) < 1e-12) {
    // Degenerates to a line; one turning point at most.
    if (Math.abs(b) > 1e-12) at(-c / b)
  } else {
    const discriminant = b * b - 4 * a * c
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant)
      at((-b + root) / (2 * a))
      at((-b - root) / (2 * a))
    }
  }
  return values
}

export function markBounds(geometry: string): MarkBox {
  const xs: number[] = []
  const ys: number[] = []
  let current: { x: number; y: number } | undefined
  let subpathStart: { x: number; y: number } | undefined
  // Each command letter with the run of coordinates that follows it.
  for (const segment of geometry.match(/[A-Za-z][^A-Za-z]*/g) ?? []) {
    const command = segment[0]
    const arity = COORDINATES_PER_COMMAND.get(command)
    if (arity === undefined) {
      throw new Error(`markBounds: unsupported path command "${command}"`)
    }
    const numbers = (segment.slice(1).match(/-?\d*\.?\d+/g) ?? []).map(Number)
    // The modulo is the repeated form — `C a b c C d e f` written as one
    // `C` with two curves after it — which is how an optimiser emits this
    // artwork.
    if (arity === 0 ? numbers.length !== 0 : numbers.length % arity !== 0) {
      throw new Error(
        `markBounds: "${command}" takes ${arity} coordinates, found ${numbers.length}, which do not pair into points`,
      )
    }
    if (arity === 0) {
      // Close. The pen goes back to where the subpath began, so anything
      // drawn after it without an intervening move starts from there and
      // not from the last endpoint. Today's artwork opens every subpath
      // with an `M`, so this only matters to the next revision of it — but
      // getting it wrong would mis-scale the icons, and the check that
      // re-renders and compares would go through here too and agree.
      current = subpathStart
      continue
    }
    for (let at = 0; at < numbers.length; at += arity) {
      const run = numbers.slice(at, at + arity)
      if (command === 'M') {
        current = { x: run[0], y: run[1] }
        subpathStart = current
        xs.push(current.x)
        ys.push(current.y)
        continue
      }
      if (!current) {
        throw new Error('markBounds: a curve before any move')
      }
      xs.push(...cubicRange(current.x, run[0], run[2], run[4]))
      ys.push(...cubicRange(current.y, run[1], run[3], run[5]))
      current = { x: run[4], y: run[5] }
    }
  }
  if (xs.length === 0) {
    throw new Error('markBounds: the path has no points')
  }
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  }
}

/** Trimmed to what a 512px canvas can tell apart, so the output is stable. */
function num(value: number): number {
  return Number(value.toFixed(4))
}

/**
 * The icon as an SVG document, ready to rasterise: the app surface edge to
 * edge, with the mark centred on top at the fraction asked for.
 *
 * Takes the geometry rather than reading `public/favicon.svg` itself so that
 * the one copy of the artwork stays the favicon's, and so this stays a pure
 * function the tests can hold to the file.
 */
export function composeAppIcon({
  geometry,
  size,
  markFraction,
}: {
  geometry: string
  size: number
  markFraction: number
}): string {
  const box = markBounds(geometry)
  // The mark's own box, not the favicon's viewBox: that viewBox is `0 0 14
  // 14` while the rings reach 13.897, and the difference is a visible
  // off-centre at icon sizes.
  const extent = Math.max(box.width, box.height)
  // A path that measures to nothing would divide to Infinity here, and
  // resvg renders that as a flat tile of background rather than failing —
  // so the generator would overwrite the icons with blanks, and the test
  // that re-renders and compares would find blanks on both sides and pass.
  if (!(extent > 0)) {
    throw new Error('composeAppIcon: the mark has no extent to scale')
  }
  const scale = (size * markFraction) / extent
  const dx = (size - box.width * scale) / 2 - box.x * scale
  const dy = (size - box.height * scale) / 2 - box.y * scale
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<rect width="${size}" height="${size}" fill="${ICON_BACKGROUND}"/>`,
    // evenodd because the mark is a single path whose concentric circles
    // alternate ink and hole; under the default non-zero rule it fills in as
    // a solid disc.
    `<path transform="translate(${num(dx)} ${num(dy)}) scale(${num(scale)})" fill="${ICON_FOREGROUND}" fill-rule="evenodd" clip-rule="evenodd" d="${geometry}"/>`,
    '</svg>',
  ].join('')
}

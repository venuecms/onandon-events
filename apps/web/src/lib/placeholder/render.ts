import { placeholderPaths, type PlaceholderPath } from './pattern'

// 3:4, matching EVENT_CARD_BOX — render.test.ts holds the two together;
// `mask-size: cover` would silently crop a drawing at any other ratio.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

// Whole px only: the mask paints at under 1 CSS px per field px (see
// MIN_STROKE), so sub-px coordinates are invisible bytes — and the pool
// retains twenty of these strings for the whole session.
const fmt = (n: number) => String(Math.round(n))

// The amplitude overscan spawns stripes well off-canvas whose wave never
// re-enters the box; a stripe beyond one edge at every sample cannot paint.
// (One edge at a time: samples sit 8px apart, far too close to jump the box.)
const offCanvas = (
  { width: stroke, points }: PlaceholderPath,
  width: number,
  height: number,
) => {
  const m = stroke / 2 + 1
  return (
    points.every(([x]) => x < -m) ||
    points.every(([x]) => x > width + m) ||
    points.every(([, y]) => y < -m) ||
    points.every(([, y]) => y > height + m)
  )
}

// Minimal escaping, not encodeURIComponent, which would also encode every
// separator and roughly half-again the string: only the characters that can
// break a data: URL inside url("…") are escaped, and attributes use single
// quotes so none of them appear.
const escapeSvg = (svg: string) =>
  svg
    .replace(/%/g, '%25')
    .replace(/#/g, '%23')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')

// An SVG data URL rather than a rasterised canvas: only the mask's alpha is
// read, the ink colour is the masked layer's business, and building a string
// needs no canvas, no main-thread PNG encode, and works identically in node.
export function renderPlaceholder(seed: number): string {
  const { width, height } = PLACEHOLDER_SIZE
  const strokes = placeholderPaths({ seed, width, height })
    .filter((path) => path.points.length > 1 && !offCanvas(path, width, height))
    .map(
      (path) =>
        `<polyline fill='none' stroke='black' stroke-width='${path.width.toFixed(2)}' stroke-linecap='round' stroke-linejoin='round' points='${path.points.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' ')}'/>`,
    )
    .join('')
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'>${strokes}</svg>`
  return `data:image/svg+xml;utf8,${escapeSvg(svg)}`
}

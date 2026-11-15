import { placeholderPaths } from './pattern'

// 3:4, matching EVENT_CARD_BOX — render.test.ts holds the two together;
// `mask-size: cover` would silently crop a drawing at any other ratio.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

// Whole px only — sub-px coordinates are invisible at mask scale (see
// MIN_STROKE) and the pool retains a session's worth of these strings.
const fmt = (n: number) => String(Math.round(n))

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
export function renderPlaceholder(seed: number, vertical: boolean): string {
  const { width, height } = PLACEHOLDER_SIZE
  const strokes = placeholderPaths({ seed, width, height, vertical })
    .filter((path) => path.points.length > 1)
    .map(
      (path) =>
        `<polyline stroke-width='${path.width.toFixed(1)}' points='${path.points.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' ')}'/>`,
    )
    .join('')
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'><g fill='none' stroke='black' stroke-linecap='round' stroke-linejoin='round'>${strokes}</g></svg>`
  return `data:image/svg+xml;utf8,${escapeSvg(svg)}`
}

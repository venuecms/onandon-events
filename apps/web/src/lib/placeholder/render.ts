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
  // One <path> per stroke width rather than one element per speck: the fixed
  // per-element markup would otherwise be ~73% of a string the pool keeps for
  // the whole session. Round linecaps paint per subpath, so the specks look
  // the same either way.
  const buckets = new Map<string, string[]>()
  for (const path of placeholderPaths({ seed, width, height, vertical })) {
    const [[x1, y1], [x2, y2]] = path.points
    const stroke = path.width.toFixed(1)
    const specks = buckets.get(stroke) ?? []
    specks.push(`M${fmt(x1)} ${fmt(y1)}L${fmt(x2)} ${fmt(y2)}`)
    buckets.set(stroke, specks)
  }
  const strokes = [...buckets]
    .map(
      ([stroke, specks]) =>
        `<path stroke-width='${stroke}' d='${specks.join('')}'/>`,
    )
    .join('')
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'><g fill='none' stroke='black' stroke-linecap='round'>${strokes}</g></svg>`
  return `data:image/svg+xml;utf8,${escapeSvg(svg)}`
}

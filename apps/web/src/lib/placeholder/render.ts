import { placeholderDots } from './pattern'

// 3:4, matching EVENT_CARD_BOX — render.test.ts holds the two together;
// `mask-size: cover` would silently crop a drawing at any other ratio.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

// Whole px only — sub-px coordinates are invisible at mask scale (see
// MIN_DOT) and the pool retains a session's worth of these strings.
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
export function renderPlaceholder(seed: number, variant: boolean): string {
  const { width, height } = PLACEHOLDER_SIZE
  // Each dot is a zero-length subpath (`M x y h0`): with a round linecap that
  // paints a disc of diameter stroke-width, at a third the markup of a
  // <circle> per dot — which matters, because the pool keeps these strings
  // for the whole session. Bucketing by diameter keeps it to one <path> per
  // stroke width; caps paint per subpath, so the dots look the same either way.
  const buckets = new Map<string, string[]>()
  for (const dot of placeholderDots({ seed, width, height, variant })) {
    const [x, y] = dot.at
    const stroke = dot.diameter.toFixed(1)
    const dots = buckets.get(stroke) ?? []
    dots.push(`M${fmt(x)} ${fmt(y)}h0`)
    buckets.set(stroke, dots)
  }
  const strokes = [...buckets]
    .map(
      ([stroke, dots]) =>
        `<path stroke-width='${stroke}' d='${dots.join('')}'/>`,
    )
    .join('')
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'><g fill='none' stroke='black' stroke-linecap='round'>${strokes}</g></svg>`
  return `data:image/svg+xml;utf8,${escapeSvg(svg)}`
}

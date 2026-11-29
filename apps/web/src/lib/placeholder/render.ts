import { placeholderDots } from './pattern'

// 3:4, matching EVENT_CARD_BOX; `mask-size: cover` would crop any other ratio.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

// Whole px: the pool retains a session's worth of these strings.
const fmt = (n: number) => String(Math.round(n))

// Only what can break a data: URL inside url("…"); attributes use single quotes.
const escapeSvg = (svg: string) =>
  svg
    .replace(/%/g, '%25')
    .replace(/#/g, '%23')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')

export function renderPlaceholder(seed: number, variant: boolean): string {
  const { width, height } = PLACEHOLDER_SIZE
  // A zero-length subpath (`M x y h0`) with a round linecap paints a disc, at a
  // third the markup of a <circle>.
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

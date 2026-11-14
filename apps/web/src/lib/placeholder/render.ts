import { placeholderPaths } from './pattern'

// 3:4, matching EVENT_CARD_BOX; `mask-size: cover` absorbs small drift but a
// ratio change there should be mirrored here or the drawing's edges crop.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

// An SVG data URL rather than a rasterised canvas: only the mask's alpha is
// read, the ink colour is the masked layer's business, and building a string
// needs no canvas, no main-thread PNG encode, and works identically in node.
export function renderPlaceholder(seed: number): string {
  const { width, height } = PLACEHOLDER_SIZE
  const strokes = placeholderPaths({ seed, width, height })
    .filter((path) => path.points.length > 1)
    .map(
      (path) =>
        `<polyline fill="none" stroke="#000" stroke-width="${path.width.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" points="${path.points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')}"/>`,
    )
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${strokes}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

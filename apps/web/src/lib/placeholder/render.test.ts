import { describe, expect, it } from 'vitest'
import { PLACEHOLDER_SIZE, renderPlaceholder } from './render'

describe('renderPlaceholder', () => {
  it('returns a decodable SVG data URL drawn at the card ratio', () => {
    const url = renderPlaceholder(1121)
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true)
    const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    expect(svg).toContain(
      `viewBox="0 0 ${PLACEHOLDER_SIZE.width} ${PLACEHOLDER_SIZE.height}"`,
    )
    // Dense enough to read as a field, and every stroke carries a width.
    const strokes = svg.match(/<polyline /g) ?? []
    expect(strokes.length).toBeGreaterThan(30)
    expect(svg).not.toContain('stroke-width="NaN"')
  })

  it('is deterministic per seed and distinct across seeds', () => {
    expect(renderPlaceholder(7)).toBe(renderPlaceholder(7))
    expect(renderPlaceholder(7)).not.toBe(renderPlaceholder(8))
  })
})

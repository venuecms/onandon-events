import { describe, expect, it } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import { PLACEHOLDER_SIZE, renderPlaceholder } from './render'

describe('renderPlaceholder', () => {
  it('draws at the ratio EVENT_CARD_BOX lays the card out in', () => {
    const aspect = /aspect-\[(\d+)\/(\d+)\]/.exec(EVENT_CARD_BOX)
    if (!aspect) throw new Error(`no aspect ratio in: ${EVENT_CARD_BOX}`)
    expect(PLACEHOLDER_SIZE.width / PLACEHOLDER_SIZE.height).toBe(
      Number(aspect[1]) / Number(aspect[2]),
    )
  })

  it('returns a decodable SVG data URL dense enough to read as a field', () => {
    const url = renderPlaceholder(1121)
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true)
    const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    expect(svg).toContain(
      `viewBox='0 0 ${PLACEHOLDER_SIZE.width} ${PLACEHOLDER_SIZE.height}'`,
    )
    const strokes = svg.match(/<polyline /g) ?? []
    expect(strokes.length).toBeGreaterThan(30)
    expect(svg).not.toContain('NaN')
    // Nothing that can break out of url("…") or the data: URL survives
    // escaping: no double quotes by construction, no raw < > #.
    const payload = url.slice(url.indexOf(',') + 1)
    expect(payload).not.toMatch(/["<>#]/)
  })

  it('ships no stripe that lies entirely outside the viewBox', () => {
    const { width, height } = PLACEHOLDER_SIZE
    for (const seed of [3, 17, 99, 1121, 2026]) {
      const url = renderPlaceholder(seed)
      const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1))
      const polylines = [...svg.matchAll(/points='([^']*)'/g)]
      expect(polylines.length).toBeGreaterThan(0)
      for (const [, attr] of polylines) {
        const nums = attr.split(' ').map(Number)
        let visible = false
        for (let i = 0; i < nums.length; i += 2) {
          // Generous margin: a stroke paints at most half its width plus the
          // round linecap past its last point.
          if (
            nums[i] >= -8 &&
            nums[i] <= width + 8 &&
            nums[i + 1] >= -8 &&
            nums[i + 1] <= height + 8
          ) {
            visible = true
            break
          }
        }
        expect(visible).toBe(true)
      }
    }
  })

  it('is deterministic per seed and distinct across seeds', () => {
    expect(renderPlaceholder(7)).toBe(renderPlaceholder(7))
    expect(renderPlaceholder(7)).not.toBe(renderPlaceholder(8))
  })
})

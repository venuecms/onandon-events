import { describe, expect, it } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import { PLACEHOLDER_SIZE, renderPlaceholder } from './render'

const SEEDS = [3, 17, 99, 1121, 2026]

const svgOf = (url: string) =>
  decodeURIComponent(url.slice(url.indexOf(',') + 1))

describe('renderPlaceholder', () => {
  it('draws at the ratio EVENT_CARD_BOX lays the card out in', () => {
    const aspect = /aspect-\[(\d+)\/(\d+)\]/.exec(EVENT_CARD_BOX)
    if (!aspect) throw new Error(`no aspect ratio in: ${EVENT_CARD_BOX}`)
    expect(PLACEHOLDER_SIZE.width / PLACEHOLDER_SIZE.height).toBe(
      Number(aspect[1]) / Number(aspect[2]),
    )
  })

  it('returns a decodable SVG data URL dense enough to read as a field', () => {
    const url = renderPlaceholder(1121, true)
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true)
    const svg = svgOf(url)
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
    // Generous margin: a stroke paints at most half its width plus the round
    // linecap past its last point.
    const MARGIN = 8
    for (const seed of SEEDS) {
      for (const vertical of [true, false]) {
        const url = renderPlaceholder(seed, vertical)
        // The pool (pool.ts) retains every one of these strings for the whole
        // session and each is inlined into card styles — unbounded growth
        // must fail loudly.
        expect(url.length).toBeLessThan(100_000)
        const polylines = [...svgOf(url).matchAll(/points='([^']*)'/g)]
        expect(polylines.length).toBeGreaterThan(0)
        for (const [, attr] of polylines) {
          const nums = attr.split(' ').map(Number)
          const visible = nums.some(
            (x, i) =>
              i % 2 === 0 &&
              x >= -MARGIN &&
              x <= width + MARGIN &&
              nums[i + 1] >= -MARGIN &&
              nums[i + 1] <= height + MARGIN,
          )
          expect(visible).toBe(true)
        }
      }
    }
  })

  it('is deterministic per seed, distinct across seeds and orientations', () => {
    expect(renderPlaceholder(7, true)).toBe(renderPlaceholder(7, true))
    expect(renderPlaceholder(7, true)).not.toBe(renderPlaceholder(8, true))
    expect(renderPlaceholder(7, true)).not.toBe(renderPlaceholder(7, false))
  })
})

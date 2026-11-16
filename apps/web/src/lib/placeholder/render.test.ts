import { describe, expect, it } from 'vitest'
import { EVENT_CARD_BOX } from '#/lib/layout'
import { placeholderDots } from './pattern'
import { PLACEHOLDER_SIZE, renderPlaceholder } from './render'

const SEEDS = [3, 17, 99, 1121, 2026]

const svgOf = (url: string) =>
  decodeURIComponent(url.slice(url.indexOf(',') + 1))

// Every `M x yh0` subpath across the drawing's width-bucketed paths.
const dotsOf = (svg: string) =>
  [...svg.matchAll(/d='([^']*)'/g)].flatMap(([, d]) =>
    d.split('M').filter(Boolean),
  )

describe('renderPlaceholder', () => {
  it('draws at the ratio EVENT_CARD_BOX lays the card out in', () => {
    const aspect = /aspect-\[(\d+)\/(\d+)\]/.exec(EVENT_CARD_BOX)
    if (!aspect) throw new Error(`no aspect ratio in: ${EVENT_CARD_BOX}`)
    expect(PLACEHOLDER_SIZE.width / PLACEHOLDER_SIZE.height).toBe(
      Number(aspect[1]) / Number(aspect[2]),
    )
  })

  it('returns a decodable SVG data URL carrying every dot', () => {
    const url = renderPlaceholder(1121, true)
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true)
    const svg = svgOf(url)
    expect(svg).toContain(
      `viewBox='0 0 ${PLACEHOLDER_SIZE.width} ${PLACEHOLDER_SIZE.height}'`,
    )
    // Rendering is lossless: one subpath per generated dot.
    expect(dotsOf(svg)).toHaveLength(
      placeholderDots({ seed: 1121, variant: true, ...PLACEHOLDER_SIZE })
        .length,
    )
    expect(svg).not.toContain('NaN')
    // Nothing that can break out of url("…") or the data: URL survives
    // escaping: no double quotes by construction, no raw < > #.
    const payload = url.slice(url.indexOf(',') + 1)
    expect(payload).not.toMatch(/["<>#]/)
  })

  it('draws dots only: every subpath is zero-length under a round cap', () => {
    // The dot IS the linecap — a zero-length subpath paints a disc of
    // diameter stroke-width. Any line command with extent here would put
    // strokes back into a texture the issue asked to be dots.
    for (const seed of SEEDS) {
      const svg = svgOf(renderPlaceholder(seed, seed % 2 === 0))
      expect(svg).toContain("stroke-linecap='round'")
      for (const dot of dotsOf(svg)) {
        expect(dot).toMatch(/^\d+ \d+h0$/)
      }
    }
  })

  it('ships no dot that lies outside the viewBox', () => {
    const { width, height } = PLACEHOLDER_SIZE
    // Generous margin: a dot paints half its stroke width past its centre.
    const MARGIN = 8
    for (const seed of SEEDS) {
      for (const variant of [true, false]) {
        const url = renderPlaceholder(seed, variant)
        // The pool (pool.ts) retains every one of these strings for the whole
        // session and each is inlined into card styles — unbounded growth
        // must fail loudly. The density retune took these from ~28KB to
        // ~100KB (max 115,115 over 120), which is what sized the pool.
        expect(url.length).toBeLessThan(130_000)
        const dots = dotsOf(svgOf(url))
        expect(dots.length).toBeGreaterThan(0)
        for (const dot of dots) {
          const [x, y] = dot.replace(/h0$/, '').split(' ').map(Number)
          expect(x).toBeGreaterThanOrEqual(-MARGIN)
          expect(x).toBeLessThanOrEqual(width + MARGIN)
          expect(y).toBeGreaterThanOrEqual(-MARGIN)
          expect(y).toBeLessThanOrEqual(height + MARGIN)
        }
      }
    }
  })

  it('is deterministic per seed, distinct across seeds and variants', () => {
    expect(renderPlaceholder(7, true)).toBe(renderPlaceholder(7, true))
    expect(renderPlaceholder(7, true)).not.toBe(renderPlaceholder(8, true))
    expect(renderPlaceholder(7, true)).not.toBe(renderPlaceholder(7, false))
  })
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderAppIcon } from '../../../scripts/icon-render.ts'
import {
  APP_ICONS,
  APPLE_TOUCH_ICON,
  ICON_BACKGROUND,
  ICON_FOREGROUND,
  MASKABLE_SAFE_FRACTION,
  composeAppIcon,
  markBounds,
} from './icons'

// The rasteriser is imported from scripts/ rather than from src/, and that is
// the point: @resvg/resvg-js is a native module with no business in a
// serverless bundle, and nothing under scripts/ can reach one. icons.ts
// itself stays pure so the manifest route can import it.

const PUBLIC = resolve(__dirname, '../../../public')
const FAVICON = resolve(PUBLIC, 'favicon.svg')
const STYLES = resolve(__dirname, '../../styles.css')

/** The `d` of the single path the Venue mark is drawn with. */
function favicon(): string {
  const svg = readFileSync(FAVICON, 'utf8')
  const match = svg.match(/\sd="([^"]+)"/)
  if (!match) throw new Error('favicon.svg has no path')
  return match[1]
}

/** Width and height off a PNG's IHDR, which is always the first chunk. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG')
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** One `--token: value;` out of the single `:root` block in styles.css. */
function cssToken(name: string): string {
  const match = readFileSync(STYLES, 'utf8').match(
    new RegExp(`--${name}:\\s*([^;]+);`),
  )
  if (!match) throw new Error(`styles.css has no --${name}`)
  return match[1].trim()
}

describe('markBounds', () => {
  it('measures the box the mark actually occupies', () => {
    // Not the favicon's viewBox: that is `0 0 14 14` while the rings reach
    // 13.897, and centring on the viewBox would leave the mark sitting a
    // little high and a little left in every icon.
    expect(markBounds(favicon())).toEqual({
      x: 0,
      y: 0,
      width: 13.897,
      height: 13.897,
    })
  })

  it('refuses a path it cannot measure instead of guessing', () => {
    // The measurement reads coordinates in x,y pairs, which only holds for
    // the move/curve commands this artwork uses. An arc or a shorthand
    // would silently shift every pair after it by one, and the icons would
    // come out subtly off-centre rather than visibly broken.
    expect(() => markBounds('M0 0A5 5 0 0 1 10 10')).toThrow(/command/i)
    expect(() => markBounds('M0 0h10v10z')).toThrow(/command/i)
  })

  it('refuses the relative forms, which look measurable and are not', () => {
    // An SVG optimiser re-exports `M100 100C101 101 …` as `m100 100c1 1 …`
    // as a matter of course. Measured as positions, those deltas give a box
    // of 1x1 near the origin instead of 3x3 at (100,100) — so the icons
    // would be mis-scaled, and the re-render check in this file would agree
    // with itself and pass.
    expect(() => markBounds('M100 100c1 1 2 2 3 3')).toThrow(/command/i)
    expect(() => markBounds('m1 1C2 2 3 3 4 4')).toThrow(/command/i)
  })

  it('accepts the commands the mark is drawn with, closed or not', () => {
    expect(markBounds('M1 2C1 2 3 4 3 4Z')).toEqual({
      x: 1,
      y: 2,
      width: 2,
      height: 2,
    })
  })

  it('measures where a curve goes, not where its handles are', () => {
    // This cubic's handles sit at y=10; the curve itself only reaches 7.5.
    // Reading the handles would scale the mark to a box larger than the ink
    // and leave it small and off-centre — and the committed-icon check
    // below could not see it, re-rendering through this same function.
    expect(markBounds('M0 0C0 10 10 10 10 0')).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 7.5,
    })
  })

  it('reads the repeated form an optimiser emits', () => {
    // One `C` carrying two curves, rather than two `C`s.
    expect(markBounds('M0 0C0 10 10 10 10 0 10 -10 20 -10 20 0')).toEqual(
      markBounds('M0 0C0 10 10 10 10 0C10 -10 20 -10 20 0'),
    )
  })

  it('refuses a path whose coordinates do not pair into points', () => {
    expect(() => markBounds('M1 2 3')).toThrow(/pair/i)
    expect(() => markBounds('M1 2C1 2 3 4 3')).toThrow(/pair/i)
    expect(() => markBounds('')).toThrow(/no points/i)
  })

  it('refuses a curve that starts from nowhere', () => {
    expect(() => markBounds('C0 0 1 1 2 2')).toThrow(/before any move/i)
  })

  it('sends the pen back to the subpath start on a close', () => {
    // A curve drawn after `Z` without an intervening move begins where the
    // subpath did, not at the last endpoint. Measured from the endpoint
    // (10,0), the second curve below would read as a box reaching x=30.
    expect(markBounds('M0 0C0 0 10 0 10 0ZC0 0 -10 0 -10 0')).toEqual({
      x: -10,
      y: 0,
      width: 20,
      height: 0,
    })
  })
})

describe('composeAppIcon', () => {
  const svg = composeAppIcon({
    geometry: favicon(),
    size: 512,
    markFraction: 0.5,
  })

  it('draws the mark from the favicon, not a second copy of it', () => {
    // Same reason venue-mark.test.tsx holds the header and the tab strip to
    // one geometry: this is a third surface for a 1.5KB path nobody diffs by
    // eye, and the generator reads that path rather than restating it.
    expect(svg).toContain(`d="${favicon()}"`)
  })

  it('fills the canvas with the app surface and the mark with its ink', () => {
    expect(svg).toContain(`fill="${ICON_BACKGROUND}"`)
    expect(svg).toContain(`fill="${ICON_FOREGROUND}"`)
    // Opaque to the edges. A home screen composites the icon over whatever
    // wallpaper the viewer picked, and a transparent icon reads as rings
    // floating on a photo rather than as an app.
    expect(svg).toMatch(/<rect width="512" height="512"/)
  })

  it('scales and centres the mark to the fraction it is given', () => {
    // 0.5 of 512 is 256, so the mark spans 128..384 on both axes, and
    // 256/13.897 is what takes the artwork's own units there.
    expect(svg).toContain('translate(128 128)')
    expect(svg).toContain('scale(18.4212)')
  })

  it('refuses a mark with nothing to scale, rather than dividing by it', () => {
    // A degenerate path scales to Infinity and translates to NaN, which
    // resvg renders as a flat tile of background instead of failing. The
    // generator would overwrite the icons with blanks and the re-render
    // check below would compare blanks to blanks and pass.
    expect(() =>
      composeAppIcon({
        geometry: 'M5 5C5 5 5 5 5 5',
        size: 512,
        markFraction: 0.5,
      }),
    ).toThrow(/extent/i)
  })

  it('keeps the even-odd rule the rings are cut with', () => {
    // The mark is one path whose circles alternate ink and hole. Under the
    // default non-zero rule it fills in as a solid disc.
    expect(svg).toContain('fill-rule="evenodd"')
  })
})

describe('the installed icon set', () => {
  it('offers the two sizes Chrome requires to call the app installable', () => {
    const any = APP_ICONS.filter((icon) => icon.purpose === 'any')
    expect(any.map((icon) => icon.size).sort((a, b) => a - b)).toEqual([
      192, 512,
    ])
  })

  it('offers a maskable icon so Android does not pad it onto a white circle', () => {
    const maskable = APP_ICONS.filter((icon) => icon.purpose === 'maskable')
    expect(maskable).not.toHaveLength(0)
    for (const icon of maskable) {
      // Everything outside the safe circle can be masked away, and the mark
      // is a circle touching its own box — so its box must fit inside.
      expect(icon.markFraction).toBeLessThanOrEqual(MASKABLE_SAFE_FRACTION)
    }
  })

  it('fills more of the canvas where nothing will be masked away', () => {
    const any = APP_ICONS.find((icon) => icon.purpose === 'any')
    const maskable = APP_ICONS.find((icon) => icon.purpose === 'maskable')
    expect(any?.markFraction).toBeGreaterThan(maskable?.markFraction ?? 1)
  })

  it('hands iOS a PNG it will not crop, at the size it draws', () => {
    // Safari ignores an SVG apple-touch-icon and falls back to a screenshot
    // of the page, so favicon.svg cannot serve this one.
    expect(APPLE_TOUCH_ICON.src).toMatch(/\.png$/)
    // And it must be an `any` icon. iOS crops nothing, so the maskable one
    // would show the mark at the fraction drawn to survive a crop that
    // never comes — small, floating, under a `sizes` that does not match.
    expect(APPLE_TOUCH_ICON.purpose).toBe('any')
    expect(APPLE_TOUCH_ICON.size).toBe(192)
    expect(APP_ICONS).toContain(APPLE_TOUCH_ICON)
  })

  it('serves each icon from a path the browser can actually fetch', () => {
    for (const icon of APP_ICONS) {
      expect(icon.src).toMatch(/^\/[a-z0-9-]+\.png$/)
    }
    expect(new Set(APP_ICONS.map((icon) => icon.src)).size).toBe(
      APP_ICONS.length,
    )
  })

  it('takes its colours from the one theme the app has', () => {
    expect(ICON_BACKGROUND).toBe(cssToken('background'))
    expect(ICON_FOREGROUND).toBe(cssToken('foreground'))
  })
})

describe('the committed icons', () => {
  const geometry = favicon()

  // Split in two deliberately. The first holds whatever platform this runs
  // on; the second is the drift guard, and is the one with a caveat.
  it.each(APP_ICONS)('$src exists, as a PNG of its declared size', (icon) => {
    // A manifest that promises a 512px icon and ships a 192px one is one of
    // the ways Chrome silently declines to offer an install.
    expect(pngSize(readFileSync(resolve(PUBLIC, icon.src.slice(1))))).toEqual({
      width: icon.size,
      height: icon.size,
    })
  })

  // `pnpm generate-pwa` writes these, and this is what makes running it a
  // step somebody has to take: a revision of the artwork changes
  // favicon.svg and the header mark, and without this the home screen would
  // keep the old rings until a human noticed. Re-run the script when it
  // fails.
  //
  // Byte equality rather than a pixel compare, which would mean carrying a
  // PNG decoder for a check whose remedy is the same either way. It costs
  // an exact version pin on @resvg/resvg-js in package.json, since an
  // encoder can change its output without changing a pixel of the drawing.
  //
  // The pin does not cover the platform axis — resvg ships a prebuilt
  // binary per platform, and these bytes have only ever been generated on
  // darwin-arm64. The rasteriser is deterministic pure Rust, so the bytes
  // are expected to match anywhere; this is written down because if that
  // expectation is ever wrong, these three failures on an untouched branch
  // are confusing out of nowhere. They would also be the *only* three, the
  // check above having passed — which is the signal that the artwork is
  // fine and the encoder is not.
  it.each(APP_ICONS)('$src is the current mark, byte for byte', (icon) => {
    const committed = readFileSync(resolve(PUBLIC, icon.src.slice(1)))
    expect(committed.equals(renderAppIcon({ ...icon, geometry }))).toBe(true)
  })
})

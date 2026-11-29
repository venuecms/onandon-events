import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { APP_ICONS, APPLE_TOUCH_ICON, ICON_BACKGROUND } from './icons'

const PUBLIC = resolve(__dirname, '../../../public')

/** Width and height off a PNG's IHDR, which is always the first chunk. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG')
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

describe('the installed icon set', () => {
  it('offers the two sizes Chrome requires to call the app installable', () => {
    const any = APP_ICONS.filter((icon) => icon.purpose === 'any')
    expect(any.map((icon) => icon.size).sort((a, b) => a - b)).toEqual([
      192, 512,
    ])
  })

  it('offers a maskable icon so Android does not pad it onto a white circle', () => {
    expect(APP_ICONS.some((icon) => icon.purpose === 'maskable')).toBe(true)
  })

  it('hands iOS a PNG it will not crop, at the size it draws', () => {
    // Safari ignores an SVG apple-touch-icon and falls back to a screenshot
    // of the page.
    expect(APPLE_TOUCH_ICON.src).toMatch(/\.png$/)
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

  it('takes its background from the one theme the app has', () => {
    expect(ICON_BACKGROUND).toBe(cssToken('background'))
  })
})

describe('the committed icons', () => {
  it.each(APP_ICONS)('$src exists, as a PNG of its declared size', (icon) => {
    // A manifest that promises a 512px icon and ships a 192px one is one of
    // the ways Chrome silently declines to offer an install.
    expect(pngSize(readFileSync(resolve(PUBLIC, icon.src.slice(1))))).toEqual({
      width: icon.size,
      height: icon.size,
    })
  })
})

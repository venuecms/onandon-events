import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND_DESCRIPTION, BRAND_NAME } from '#/lib/brand'
import { luminance } from '#/test/theme'
import { APP_ICONS, APPLE_TOUCH_ICON, ICON_BACKGROUND } from './icons'
import {
  MANIFEST_FILE,
  MANIFEST_PATH,
  PWA_LINKS,
  PWA_META,
  buildManifest,
  serializeManifest,
} from './manifest'

const PUBLIC = resolve(__dirname, '../../../public')

const manifest: unknown = JSON.parse(JSON.stringify(buildManifest()))
function field(name: string): unknown {
  return (manifest as Record<string, unknown>)[name]
}

function meta(name: string): string | undefined {
  return PWA_META.find((entry) => entry.name === name)?.content
}

describe('the web app manifest', () => {
  it('names the app the way an install dialog asks for', () => {
    expect(field('name')).toBe(BRAND_NAME)
    expect(field('short_name')).toBe(BRAND_NAME)
    expect(field('description')).toBe(BRAND_DESCRIPTION)
  })

  it('opens at the root, in its own window, scoped to the whole app', () => {
    expect(field('start_url')).toBe('/')
    expect(field('scope')).toBe('/')
    expect(field('display')).toBe('standalone')
  })

  it('declares a stable identity so a reinstall is the same app', () => {
    expect(field('id')).toBe('/')
  })

  it('does not point the install dialog at an app store listing', () => {
    expect(field('prefer_related_applications')).toBe(false)
  })

  it('paints the window chrome in the app surface, not a browser default', () => {
    expect(field('theme_color')).toBe(ICON_BACKGROUND)
    expect(field('background_color')).toBe(ICON_BACKGROUND)
  })

  it('carries every icon, with the purpose each one is for', () => {
    expect(field('icons')).toEqual(
      APP_ICONS.map((icon) => ({
        src: icon.src,
        sizes: `${icon.size}x${icon.size}`,
        type: 'image/png',
        purpose: icon.purpose,
      })),
    )
  })

  it('survives the trip through JSON with nothing dropped', () => {
    // An `undefined` field disappears silently here, and a missing one loses installability.
    expect(Object.values(manifest as Record<string, unknown>)).not.toContain(
      undefined,
    )
  })

  it('is what public/ actually serves', () => {
    // Regenerate with `pnpm --filter @onandon/events-web generate-pwa`. Not a route:
    // TanStack Start 404s a `Sec-Fetch-Dest: manifest` request.
    expect(readFileSync(resolve(PUBLIC, MANIFEST_FILE), 'utf8')).toBe(
      serializeManifest(),
    )
  })
})

describe('the head the document carries', () => {
  it('links the manifest, which is how any of it is found', () => {
    const link = PWA_LINKS.find((entry) => entry.rel === 'manifest')
    expect(link?.href).toBe(MANIFEST_PATH)
  })

  it('links a PNG apple-touch-icon, which is all iOS reads', () => {
    const link = PWA_LINKS.find((entry) => entry.rel === 'apple-touch-icon')
    expect(link?.href).toBe(APPLE_TOUCH_ICON.src)
    expect(link?.sizes).toBe(
      `${APPLE_TOUCH_ICON.size}x${APPLE_TOUCH_ICON.size}`,
    )
  })

  it('asks iOS for a standalone window, in both spellings', () => {
    expect(meta('mobile-web-app-capable')).toBe('yes')
    expect(meta('apple-mobile-web-app-capable')).toBe('yes')
  })

  it('labels the icon with the short name, not the page title', () => {
    expect(meta('apple-mobile-web-app-title')).toBe(BRAND_NAME)
  })

  it('keeps the status bar on the same side of light as the app', () => {
    expect(meta('apple-mobile-web-app-status-bar-style')).toBe('default')
    expect(luminance(ICON_BACKGROUND)).toBeGreaterThan(0.5)
  })

  it('tints the browser chrome the same colour as the manifest does', () => {
    expect(meta('theme-color')).toBe(ICON_BACKGROUND)
  })
})

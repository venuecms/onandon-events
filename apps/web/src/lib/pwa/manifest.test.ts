import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_SHORT_NAME } from '#/lib/brand'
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

/** The manifest as a browser receives it — through JSON, as the file holds it. */
const manifest: unknown = JSON.parse(JSON.stringify(buildManifest()))
function field(name: string): unknown {
  return (manifest as Record<string, unknown>)[name]
}

function meta(name: string): string | undefined {
  return PWA_META.find((entry) => entry.name === name)?.content
}

describe('the web app manifest', () => {
  // Chrome will not offer to install the app unless all of these are
  // present, and it reports no reason when one is missing — it simply never
  // shows the menu item. Each line here is one of its criteria.
  it('names the app the way an install dialog asks for', () => {
    expect(field('name')).toBe(BRAND_NAME)
    expect(field('short_name')).toBe(BRAND_SHORT_NAME)
    expect(field('description')).toBe(BRAND_DESCRIPTION)
  })

  it('opens at the root, in its own window, scoped to the whole app', () => {
    expect(field('start_url')).toBe('/')
    expect(field('scope')).toBe('/')
    expect(field('display')).toBe('standalone')
  })

  it('declares a stable identity so a reinstall is the same app', () => {
    // Without `id`, the identity is start_url — so changing where the app
    // opens would orphan every copy already on a home screen.
    expect(field('id')).toBe('/')
  })

  it('does not point the install dialog at an app store listing', () => {
    expect(field('prefer_related_applications')).toBe(false)
  })

  it('paints the window chrome in the app surface, not a browser default', () => {
    // background_color is what the OS fills the splash with before the first
    // paint, and ICON_BACKGROUND is checked against --background in
    // icons.test.ts — so this holds the splash to the app's own surface
    // whichever way the theme goes (it went from near-black to paper in
    // VEN-1030).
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
    // An `undefined` field disappears silently here rather than failing, and
    // a missing one is how installability is lost.
    expect(Object.values(manifest as Record<string, unknown>)).not.toContain(
      undefined,
    )
  })

  it('is what public/ actually serves', () => {
    // `pnpm --filter @onandon/web generate-pwa` writes that file, and this is
    // what makes running it a step somebody has to take: a rename in brand.ts
    // changes the function above and nothing a browser can read until the
    // file is rewritten.
    //
    // The file is not a route on purpose. A browser fetches a manifest with
    // `Sec-Fetch-Dest: manifest`, and TanStack Start's dispatch answers that
    // with a 404 — so a file route serves this correctly to curl, to the
    // page's own `fetch()`, and to nothing that installs the app.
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
    // iOS takes the home screen icon from this link. It does not read the
    // manifest icons for it, and it does not render an SVG one.
    const link = PWA_LINKS.find((entry) => entry.rel === 'apple-touch-icon')
    expect(link?.href).toBe(APPLE_TOUCH_ICON.src)
    expect(link?.sizes).toBe(
      `${APPLE_TOUCH_ICON.size}x${APPLE_TOUCH_ICON.size}`,
    )
  })

  it('asks iOS for a standalone window, in both spellings', () => {
    // `mobile-web-app-capable` is the standard name and the one Chrome warns
    // about the absence of; the `apple-` prefixed one is what an iOS older
    // than 17 reads. Dropping either loses a platform.
    expect(meta('mobile-web-app-capable')).toBe('yes')
    expect(meta('apple-mobile-web-app-capable')).toBe('yes')
  })

  it('labels the icon with the short name, not the page title', () => {
    // Left out, iOS writes the <title> under the icon — which here is the
    // name, an em dash and a tagline, truncated mid-word.
    expect(meta('apple-mobile-web-app-title')).toBe(BRAND_SHORT_NAME)
  })

  it('keeps the status bar on the same side of light as the app', () => {
    // iOS only takes one of three words here, so this cannot be derived
    // from --background — it has to be chosen, and it stayed `black` for a
    // day after the app became paper (VEN-1030), which draws a black band
    // above a #fafafa page. `default` is the light strip with dark glyphs.
    //
    // Not `black-translucent`: translucent hands the app the area under the
    // clock, and the layout would have to inset itself out of it.
    expect(meta('apple-mobile-web-app-status-bar-style')).toBe('default')
    // The paired half of the claim: the surface behind the strip is light.
    expect(luminance(ICON_BACKGROUND)).toBeGreaterThan(0.5)
  })

  it('tints the browser chrome the same colour as the manifest does', () => {
    expect(meta('theme-color')).toBe(ICON_BACKGROUND)
  })
})

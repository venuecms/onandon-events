// No service worker: Chrome dropped that install requirement. Written to
// public/ by `generate-pwa`, since TanStack Start 404s `Sec-Fetch-Dest: manifest`.

// Extensioned relative imports: `node scripts/generate-pwa.ts` resolves this without Vite.
import { BRAND_DESCRIPTION, BRAND_NAME } from '../brand.ts'
import { APP_ICONS, APPLE_TOUCH_ICON, ICON_BACKGROUND } from './icons.ts'

export const MANIFEST_FILE = 'manifest.webmanifest'

/** The `<link rel="manifest">` target. */
export const MANIFEST_PATH = `/${MANIFEST_FILE}`

export interface WebAppManifest {
  id: string
  name: string
  short_name: string
  description: string
  start_url: string
  scope: string
  display: 'standalone'
  theme_color: string
  background_color: string
  prefer_related_applications: false
  icons: ReadonlyArray<{
    src: string
    sizes: string
    type: string
    purpose: AppIconPurpose
  }>
}

type AppIconPurpose = 'any' | 'maskable'

export function buildManifest(): WebAppManifest {
  return {
    // Stated: left out, the identity is start_url, and moving it would orphan installs.
    id: '/',
    name: BRAND_NAME,
    short_name: BRAND_NAME,
    description: BRAND_DESCRIPTION,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: ICON_BACKGROUND,
    background_color: ICON_BACKGROUND,
    // Stated false rather than omitted: it is one of Chrome's install criteria.
    prefer_related_applications: false,
    icons: APP_ICONS.map((icon) => ({
      src: icon.src,
      sizes: `${icon.size}x${icon.size}`,
      type: 'image/png',
      purpose: icon.purpose,
    })),
  }
}

export function serializeManifest(): string {
  return `${JSON.stringify(buildManifest(), null, 2)}\n`
}

export interface HeadLink {
  rel: string
  href: string
  sizes?: string
  type?: string
}

export interface HeadMeta {
  name: string
  content: string
}

export const PWA_LINKS: ReadonlyArray<HeadLink> = [
  { rel: 'manifest', href: MANIFEST_PATH },
  // Safari reads only this for the home screen icon, and no SVG.
  {
    rel: 'apple-touch-icon',
    href: APPLE_TOUCH_ICON.src,
    sizes: `${APPLE_TOUCH_ICON.size}x${APPLE_TOUCH_ICON.size}`,
  },
]

export const PWA_META: ReadonlyArray<HeadMeta> = [
  // Both spellings: the standard one, and the `apple-` one iOS before 17 reads.
  { name: 'mobile-web-app-capable', content: 'yes' },
  { name: 'apple-mobile-web-app-capable', content: 'yes' },
  // Left out, iOS uses the document title, cut off mid-word.
  { name: 'apple-mobile-web-app-title', content: BRAND_NAME },
  // iOS allows three values; `default` is the light strip. `black-translucent`
  // would make every page inset itself out from under the clock.
  { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
  { name: 'theme-color', content: ICON_BACKGROUND },
]

/**
 * What makes the app installable on a phone (VEN-1016).
 *
 * Two halves that a browser needs both of: the manifest below, which is what
 * Chrome reads before it will offer "Install app" and what tells either OS to
 * open the app in its own window rather than in a tab, and the head tags,
 * which are the only thing iOS reads at all — Safari takes the home screen
 * icon and the label under it from `<link>`/`<meta>`, not from here.
 *
 * Deliberately no service worker. Chrome dropped that requirement in 108 on
 * Android and 112 on desktop, and said why: sites were adding empty fetch
 * handlers to pass the check, which cost performance and bought the viewer
 * nothing. A worker whose only job is to exist would be that. One that
 * actually cached would have to decide what a signed-in page is safe to
 * keep, and that is its own piece of work, not a side effect of this one.
 *
 * `buildManifest` is not served from a route. It is written to
 * `public/manifest.webmanifest` by `pnpm --filter @atoll/web generate-pwa`,
 * because a file route cannot answer the only request that matters: TanStack
 * Start dispatches on `Sec-Fetch-Dest`, and a browser fetches a manifest with
 * `Sec-Fetch-Dest: manifest`, which reaches no handler and 404s. Everything
 * else — curl, a `fetch()` from the page, a devtools "view manifest" —
 * resolves it fine, so the route looked correct from every angle except a
 * real install. See manifest.test.ts for the check that keeps the committed
 * file equal to this function.
 */
// Extensioned relative imports, as every module in packages/core has for the
// same reason: `node scripts/generate-pwa.ts` resolves this module without Vite,
// and `#/lib/brand` lands on an extensionless path node will not complete.
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_SHORT_NAME } from '../brand.ts'
import { APP_ICONS, APPLE_TOUCH_ICON, ICON_BACKGROUND } from './icons.ts'

/** The generated file under `public/`. */
export const MANIFEST_FILE = 'manifest.webmanifest'

/** Where it is served from; the `<link rel="manifest">` target. */
export const MANIFEST_PATH = `/${MANIFEST_FILE}`

/** The subset of the manifest the app actually states. */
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
    // The app's identity, stated rather than inferred. Left out, the
    // identity is start_url — so moving where the app opens would orphan
    // every copy already on a home screen and install a second one beside
    // it.
    id: '/',
    name: BRAND_NAME,
    // What fits under an icon, which since VEN-1095 is the whole name — the
    // budget and the derivation both live in brand.ts rather than being
    // restated here, where they went stale through one rename already.
    short_name: BRAND_SHORT_NAME,
    description: BRAND_DESCRIPTION,
    start_url: '/',
    // The whole origin, so a link out of the feed stays in the app window.
    // Login is the exception and leaves scope by nature: the viewer's own
    // PDS hosts the consent screen, so that leg happens in a browser and
    // returns to /oauth/callback.
    scope: '/',
    display: 'standalone',
    theme_color: ICON_BACKGROUND,
    // The splash the OS paints before the first frame. The app's own paper,
    // so an install does not open on a flash of some other surface.
    background_color: ICON_BACKGROUND,
    // Stated false rather than omitted: it is one of Chrome's install
    // criteria, and there is no store listing to prefer.
    prefer_related_applications: false,
    icons: APP_ICONS.map((icon) => ({
      src: icon.src,
      sizes: `${icon.size}x${icon.size}`,
      type: 'image/png',
      purpose: icon.purpose,
    })),
  }
}

/** The manifest exactly as the committed file holds it. */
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
  // The one icon Safari reads for a home screen. It does not take the
  // manifest's icons for it, and it does not render an SVG here — without
  // this link iOS puts a screenshot of the page on the home screen.
  {
    rel: 'apple-touch-icon',
    href: APPLE_TOUCH_ICON.src,
    sizes: `${APPLE_TOUCH_ICON.size}x${APPLE_TOUCH_ICON.size}`,
  },
]

export const PWA_META: ReadonlyArray<HeadMeta> = [
  // Both spellings on purpose. The unprefixed one is the standard, and the
  // one Chrome logs about when it is missing; the `apple-` prefixed one is
  // what an iOS older than 17 reads to open the app without Safari's
  // chrome. Dropping either loses a platform.
  { name: 'mobile-web-app-capable', content: 'yes' },
  { name: 'apple-mobile-web-app-capable', content: 'yes' },
  // What iOS writes under the icon. Left out it uses the document title,
  // which here is the name, an em dash and a tagline, cut off mid-word.
  { name: 'apple-mobile-web-app-title', content: BRAND_SHORT_NAME },
  // `default` — which on iOS means a light strip with dark glyphs — because
  // the app is paper. It was `black` for the near-black theme; left there it
  // draws a black band above a #fafafa page (VEN-1030).
  //
  // Not `black-translucent`: translucent hands the app the strip under the
  // clock, and every page would have to inset itself out of it.
  { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
  // The address bar in a tab, and the window chrome once installed.
  { name: 'theme-color', content: ICON_BACKGROUND },
]

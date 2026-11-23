// Writes what an install reads: `pnpm --filter @onandon/web generate-pwa`.
//
//   public/manifest.webmanifest  from src/lib/pwa/manifest.ts
//   public/icon-*.png            from public/favicon.svg
//
// Run this after a revision of the Venue mark or of anything the manifest
// states — the product name, the description, the theme colour.
//
// Both are committed files under public/ rather than routes or build output.
// public/ is what Vite serves in dev and copies verbatim into the deploy, so
// there is no handler to route around and no plugin ordering question around
// the one file the install depends on. The manifest in particular *cannot*
// be a route: a browser fetches it with `Sec-Fetch-Dest: manifest`, which
// TanStack Start's dispatch answers with a 404.
//
// Its content-type is left to whatever serves it, which does vary — Vite
// gives `application/manifest+json`, a plain static handler can give
// `application/octet-stream`. Measured rather than assumed: Chrome parses
// the manifest and reports no installability errors either way.
//
// `src/lib/pwa/manifest.test.ts` and `src/lib/pwa/icons.test.ts` are what
// make running this a step somebody has to take: they re-derive both and
// compare.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP_ICONS } from '../src/lib/pwa/icons.ts'
import { MANIFEST_FILE, serializeManifest } from '../src/lib/pwa/manifest.ts'
import { markGeometry, renderAppIcon } from './icon-render.ts'

const PUBLIC = resolve(import.meta.dirname, '../public')

function main(): void {
  const manifest = serializeManifest()
  writeFileSync(resolve(PUBLIC, MANIFEST_FILE), manifest)
  console.log(`generate-pwa: wrote public/${MANIFEST_FILE}`)

  const geometry = markGeometry()
  for (const icon of APP_ICONS) {
    const png = renderAppIcon({ ...icon, geometry })
    writeFileSync(resolve(PUBLIC, icon.src.slice(1)), png)
    console.log(`generate-pwa: wrote public${icon.src} (${png.length} bytes)`)
  }
}

main()

// Writes what an install reads: `pnpm --filter @onandon/events-web generate-pwa`.
// Run it after a revision of the mark or of anything the manifest states.
//
//   public/manifest.webmanifest  from src/lib/pwa/manifest.ts
//   public/icon-*.png            from public/favicon.svg
//
// Committed files under public/ rather than routes: the manifest *cannot* be
// a route, since a browser fetches it with `Sec-Fetch-Dest: manifest`, which
// TanStack Start's dispatch answers with a 404. `src/lib/pwa/manifest.test.ts`
// and `src/lib/pwa/icons.test.ts` re-derive both and compare, which is what
// makes running this a step somebody has to take.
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

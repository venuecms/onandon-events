// Writes public/manifest.webmanifest from src/lib/pwa/manifest.ts:
// `pnpm --filter @onandon/events-web generate-pwa`.
//
// A committed file rather than a route: a browser fetches the manifest with
// `Sec-Fetch-Dest: manifest`, which TanStack Start's dispatch answers with a
// 404. `src/lib/pwa/manifest.test.ts` re-derives it and compares.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MANIFEST_FILE, serializeManifest } from '../src/lib/pwa/manifest.ts'

const PUBLIC = resolve(import.meta.dirname, '../public')

function main(): void {
  const manifest = serializeManifest()
  writeFileSync(resolve(PUBLIC, MANIFEST_FILE), manifest)
  console.log(`generate-pwa: wrote public/${MANIFEST_FILE}`)
}

main()

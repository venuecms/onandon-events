// `pnpm --filter @onandon/events-web generate-pwa`. A committed file, not a route: TanStack Start 404s a
// `Sec-Fetch-Dest: manifest` request. `src/lib/pwa/manifest.test.ts` re-derives it and compares.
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

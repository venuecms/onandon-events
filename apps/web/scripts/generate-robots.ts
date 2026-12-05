// `pnpm --filter @onandon/events-web generate-robots`. A committed file, not a route: a static
// asset answers a crawler without waking a function. `src/lib/seo/robots.test.ts` re-derives it.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROBOTS_FILE, serializeRobots } from '../src/lib/seo/robots.ts'

const PUBLIC = resolve(import.meta.dirname, '../public')

function main(): void {
  writeFileSync(resolve(PUBLIC, ROBOTS_FILE), serializeRobots())
  console.log(`generate-robots: wrote public/${ROBOTS_FILE}`)
}

main()

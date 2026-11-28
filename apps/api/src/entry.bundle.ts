import { bundle } from './build.ts'

// `pnpm bundle`. Writes the server and nothing else: no schema is applied and
// no deployment is decided, so this is safe to run from anywhere, including a
// recursive build in another app's deploy.

const report = await bundle()
console.info(
  `${report.outfile} — ${Math.round(report.bytes / 1024)} KB for ${report.target}`,
)

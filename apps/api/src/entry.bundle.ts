import { bundle } from './build.ts'

// Applies no schema, so it is safe to run anywhere, including another app's recursive build.

const report = await bundle()
console.info(
  `${report.outfile} — ${Math.round(report.bytes / 1024)} KB for ${report.target}`,
)

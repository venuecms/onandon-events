import { migrateOnDeploy } from '../../migrate.ts'
import { planRegions, writeBuildOutput } from './build.ts'

// No `.env` is loaded: only the deployment's own environment may decide whether a database is migrated.
// The migration runs first so its refusal stops the build before anything deployable exists —
// which is why anything else that can refuse the build must refuse before it.
// `process.exitCode`, not `process.exit`, which drops buffered log output on a pipe.

const regions = planRegions(process.env.FUNCTION_REGIONS)

process.exitCode = migrateOnDeploy()

if (process.exitCode === 0) await writeBuildOutput({ regions })

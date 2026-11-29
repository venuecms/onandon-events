import { migrateOnDeploy } from '../../migrate.ts'
import { writeBuildOutput } from './build.ts'

// No `.env` is loaded: only the deployment's own environment may decide whether a database is migrated.
// The migration runs first so its refusal stops the build before anything deployable exists.
// `process.exitCode`, not `process.exit`, which drops buffered log output on a pipe.

process.exitCode = migrateOnDeploy()

if (process.exitCode === 0) await writeBuildOutput()

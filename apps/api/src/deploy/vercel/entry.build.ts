import { migrateOnDeploy } from '../../migrate.ts'
import { writeBuildOutput } from './build.ts'

// The build command in `vercel.json`, and the whole of that build: apply
// `supabase/migrations/` if this is a production deploy, then write the
// deployment itself.
//
// No `.env` is loaded, unlike the server entries: the only environment that
// may decide whether a database gets migrated is the deployment's own, and a
// file that happened to be in the build image would be the one way a checkout
// could point this at something else.
//
// The migration goes first and its refusals stop the build: a schema this
// deployment's code requires has to be in place before that code can serve,
// and a build that refuses should refuse before it has produced anything
// deployable.
//
// `process.exitCode` rather than `process.exit`, which drops whatever of the
// log is still buffered when stdout is a pipe — and in a build it always is.

process.exitCode = migrateOnDeploy()

if (process.exitCode === 0) await writeBuildOutput()

import { migrateOnDeploy } from './migrate.ts'

// This project's Vercel build command (`apps/api/vercel.json`). It applies
// `supabase/migrations/` on a production build and does nothing on any other,
// which is the whole of the build — the `api/` functions are compiled by the
// platform from source either way.
//
// No `.env` is loaded, unlike the server entries: the only environment that
// may decide whether a database gets migrated is the deployment's own, and a
// file that happened to be in the build image would be the one way a checkout
// could point this at something else.
//
// `process.exitCode` rather than `process.exit`, which drops whatever of the
// log is still buffered when stdout is a pipe — and in a build it always is.

process.exitCode = migrateOnDeploy()

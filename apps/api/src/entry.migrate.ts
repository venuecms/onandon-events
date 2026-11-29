import { migrateOnDeploy } from './migrate.ts'

// The schema half of a build, for a host whose build is a command rather than
// an adapter: `node src/entry.migrate.ts && node src/entry.bundle.ts`. It
// applies `supabase/migrations/` on a production deploy and does nothing on
// any other, so running it by hand from a checkout is a no-op.
//
// No `.env` is loaded, unlike the server entries: the only environment that
// may decide whether a database gets migrated is the deployment's own, and a
// file that happened to be in the build image would be the one way a checkout
// could point this at something else.
//
// `process.exitCode` rather than `process.exit`, which drops whatever of the
// log is still buffered when stdout is a pipe — and in a build it always is.

process.exitCode = migrateOnDeploy()

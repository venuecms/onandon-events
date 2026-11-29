import { migrateOnDeploy } from './migrate.ts'

// Applies `supabase/migrations/` on a production deploy only; anywhere else it is a no-op.
// No `.env` is loaded: only the deployment's own environment may decide whether a database is migrated.
// `process.exitCode`, not `process.exit`, which drops buffered log output on a pipe.

process.exitCode = migrateOnDeploy()

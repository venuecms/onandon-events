// Deliberately not a barrel. Re-exporting the event store here would pull
// `pg`, `redis` and `ws` in behind it, so a consumer that only wanted a type
// would pay for all three — every module is its own entry point instead
// (`@atoll/core/events/store`, `@atoll/core/config`, `@atoll/core/db/reads`).
//
// Auth follows in VEN-1109, and the Hono service that hosts all of it in
// VEN-1111.
export {}

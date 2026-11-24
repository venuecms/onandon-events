// Deliberately not a barrel. Re-exporting the event store here would pull
// `pg`, `redis` and `ws` in behind it, so a consumer that only wanted a type
// would pay for all three — every module is its own entry point instead
// (`@onandon-events/core/events/store`, `@onandon-events/core/config`, `@onandon-events/core/db/reads`).
//
// Auth included, since VEN-1109: `@onandon-events/core/auth/session`,
// `@onandon-events/core/auth/logout`, `@onandon-events/core/auth/callback`. The Hono service
// that hosts all of it follows in VEN-1111.
export {}

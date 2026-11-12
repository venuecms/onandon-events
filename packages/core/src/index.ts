// The backend with no framework attached: db, redis, cache, the event store,
// ingest, and auth are moved in here by VEN-1108 and VEN-1109. Empty until
// then — the package exists now so the boundary it enforces (no react, no
// vite, no tanstack; see tests/package-boundaries.test.ts) is in place before
// any code arrives.
export {}

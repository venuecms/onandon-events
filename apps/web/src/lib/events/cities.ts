// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too — the city picker and /welcome both. The API
// resolves the same curated list, so one copy of it is the point.

export * from '@onandon-events/core/events/cities'

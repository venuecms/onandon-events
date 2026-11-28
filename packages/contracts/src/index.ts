// Zod schemas and domain types shared by apps/api, apps/web, and
// @onandon/events-api-client — one source of truth for validation and for the OpenAPI
// document. Isomorphic by rule: nothing node-only, nothing react, and no
// import of @onandon/events-core or any app.
//
// Two kinds of schema live here, and the naming keeps them apart. A plain
// `<thing>Schema` is the contract — the shape a handler receives and the one
// zod-to-openapi reads. A `<thing>InputSchema` is that contract preceded by
// the coercion a request needs, because JSON query params and hand-built
// bodies arrive loosely typed; it is what a `.validator()` or `createRoute`
// request should use. See ./schema.ts.
export * from './activity.ts'
export * from './auth.ts'
export * from './coerce.ts'
export * from './constants.ts'
export * from './curation.ts'
export * from './events.ts'
export * from './map.ts'
export * from './onboarding.ts'
export * from './posts.ts'
export * from './problem.ts'
export * from './primitives.ts'
export * from './rsvp.ts'
export * from './schema.ts'
export * from './venues.ts'
export * from './viewer.ts'

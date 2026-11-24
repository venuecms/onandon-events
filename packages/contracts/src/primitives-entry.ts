// `@onandon-events/contracts/primitives` — the half of this package that carries no
// zod: the coercion rules, the lexicon NSIDs, the token sets and the field
// caps. The root entry builds every schema at module scope, so importing one
// *value* from it pulls zod in whole.
//
// This split is what keeps zod out of apps/web's client bundle, and the
// margin is thin: a plain export in a `createServerFn` module survives the
// client compilation (VEN-841), a route's validateSearch reaching the root
// entry puts every schema in the entry chunk, and a `types.ts` re-exporting a
// schema value rather than a type does the same for most of the UI. All three
// happened while this was written; each looked entirely ordinary.
//
// Nothing here may import a schema — tests/workspace.test.ts walks this
// module's graph and fails if anything in it reaches zod.
export * from './coerce.ts'
export * from './constants.ts'
export * from './primitives.ts'

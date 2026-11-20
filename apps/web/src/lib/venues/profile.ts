// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too. The domain types and the param coercions it used
// to carry are @atoll/contracts' now; what is left is behaviour the app and
// the API share, which is why one copy of it lives on the API's side of the
// line — see the boundary in lib/client-safe-imports.test.ts.

export * from '@atoll/core/venues/profile'

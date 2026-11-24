// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too. The domain types and the param coercions it used
// to carry are @onandon-events/contracts' now; what is left is behaviour the app and
// the API share, and VEN-1116 is what removes this arrow.

export * from '@onandon-events/core/venues/profile'

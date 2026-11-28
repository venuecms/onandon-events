// Shared normalization for user-supplied filter params. Trims, drops empties,
// and treats the UI's "all" Select sentinel as unset so the same rule applies
// at the route boundary and inside server functions.
//
// Owned by @onandon/events-contracts: the schemas that validate the API are built from
// these, and a route's validateSearch has to agree with them down to the
// trimming. Re-exported so core's own callers keep their import path.
export { cleanParam, numberParam } from '@onandon/events-contracts/primitives'

// Where to send the viewer after sign-in. The value round-trips through the
// OAuth `state` parameter and the /login search string, so it is untrusted on
// both ends: anything but an app-internal path must collapse to "no opinion"
// (the caller falls back to /) or the login flow becomes an open redirect.
//
// Owned by @onandon/events-contracts, which coerces the login input with it.
export { sanitizeReturnTo } from '@onandon/events-contracts/primitives'

// Untrusted on both ends: anything but an app-internal path must collapse, or
// the login flow is an open redirect.
export { sanitizeReturnTo } from '@onandon/events-contracts/primitives'

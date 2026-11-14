// Links (artist pages, event ticket/website URIs) originate from arbitrary
// ATProto repos, so they are untrusted. Only surface a value as an anchor href
// when we can confirm it is an http(s) URL; anything else (javascript:, data:,
// at:// which isn't browser-navigable, garbage) is dropped so it renders as
// plain text instead.
//
// Both rules are @atoll/contracts': they gate API input (a venue claim's link,
// every DID route param) as much as rendering, and a value the API accepts and
// the renderer refuses is a bug either way round. Re-exported from here so
// core's own callers keep their import path.
export { isDid, safeHref } from '@atoll/contracts/primitives'

// The stored location selection, read the same way on both sides of the SSR
// boundary (VEN-1081).
//
// The header's location control renders on every page, and on the ones whose
// URL carries no location — /saved, /activity, an event page — the store is
// the only thing that knows where the viewer is searching. Reading it after
// mount would have been simpler, but it puts a visible "Anywhere" in the
// server HTML of every one of those pages, which then flips to the city at
// hydration: the exact flicker the persistence exists to prevent.
//
// So: one call, synchronous on both sides, answering from the same cookie.
// `createIsomorphicFn` picks the branch at build time, which is what keeps
// `@tanstack/react-start/server` out of the client bundle — the same split
// createServerFn applies to its handler, without the round trip, because
// there is nothing here the client cannot read for itself.
//
// Not the route-context read the beforeLoad restore uses (fetchStoredLocation,
// a server fn): that one is awaited, and root's beforeLoad is deliberately
// free of awaits so no child loader waits behind it.

import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import {
  LOCATION_COOKIE,
  parseStoredLocation,
  readLocationSelection,
} from './location-selection'
import type { LocationSelection } from './location-selection'

export const readStoredLocation = createIsomorphicFn()
  .server((): LocationSelection | null => {
    try {
      return parseStoredLocation(getCookie(LOCATION_COOKIE))
    } catch {
      // No request in scope to read a cookie from. Every other failure to
      // reach the store degrades to "never chose" (see documentJar), and a
      // preference is never worth crashing a render over.
      return null
    }
  })
  .client((): LocationSelection | null => readLocationSelection())

// The stored location selection, read the same way on both sides of the SSR
// boundary (VEN-1081, VEN-1085).
//
// Since the location left the URL this is how every surface finds out where
// the viewer is searching: the loader that primes a feed read, the component
// that renders it, and the header control that labels it. Reading it after
// mount would have been simpler, but it puts an unlocated feed and a visible
// "Anywhere" in the server HTML of every page, which then flips at hydration
// — and the feed read would be paid twice, once for each location.
//
// So: one call, synchronous on both sides, answering from the same cookie.
// `createIsomorphicFn` picks the branch at build time, which is what keeps
// `@tanstack/react-start/server` out of the client bundle — the same split
// createServerFn applies to its handler, without the round trip, because
// there is nothing here the client cannot read for itself.

import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { cookieValue } from '@onandon-events/core/http/cookies'
import {
  LOCATION_COOKIE,
  parseStoredLocation,
  readLocationCookie,
} from './location-selection'
import type { LocationSelection } from './location-selection'

/**
 * The stored value a request carries, which is the whole of what the server
 * branch below decides (VEN-1109) — `getRequest` only finds the request to
 * hand it.
 */
export function storedLocationCookieOf(request: {
  headers: Pick<Headers, 'get'>
}): string | null {
  return cookieValue(request.headers.get('cookie'), LOCATION_COOKIE) ?? null
}

// The raw cookie value. Unparsed on purpose: this is also the snapshot the
// store hook subscribes to, and a string is comparable where a parsed
// selection is a fresh object every time (see use-stored-location.ts).
export const readStoredLocationCookie = createIsomorphicFn()
  .server((): string | null => {
    try {
      return storedLocationCookieOf(getRequest())
    } catch {
      // No request in scope to read a cookie from. Every other failure to
      // reach the store degrades to "never chose" (see documentJar), and a
      // preference is never worth crashing a render over.
      return null
    }
  })
  .client((): string | null => readLocationCookie())

export function readStoredLocation(): LocationSelection | null {
  return parseStoredLocation(readStoredLocationCookie())
}

// Read synchronously on both sides of SSR, so server HTML never shows an
// unlocated feed that flips at hydration. `createIsomorphicFn` keeps
// `@tanstack/react-start/server` out of the client bundle.

import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { cookieValue } from '@onandon/events-core/http/cookies'
import {
  LOCATION_COOKIE,
  parseStoredLocation,
  readLocationCookie,
} from './location-selection'
import type { LocationSelection } from './location-selection'

export function storedLocationCookieOf(request: {
  headers: Pick<Headers, 'get'>
}): string | null {
  return cookieValue(request.headers.get('cookie'), LOCATION_COOKIE) ?? null
}

// Unparsed: also the store hook's snapshot, and a string compares by value.
export const readStoredLocationCookie = createIsomorphicFn()
  .server((): string | null => {
    try {
      return storedLocationCookieOf(getRequest())
    } catch {
      // No request in scope; degrade to "never chose".
      return null
    }
  })
  .client((): string | null => readLocationCookie())

export function readStoredLocation(): LocationSelection | null {
  return parseStoredLocation(readStoredLocationCookie())
}

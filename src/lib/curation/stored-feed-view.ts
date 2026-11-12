// The stored feed shape, read the same way on both sides of the SSR boundary
// (VEN-1117) — the same split, and for the same reason, as the location's
// stored-location.ts: the For You feed is server-rendered, so the component
// deciding its shape runs on the server for the first document and on the
// client for every navigation after it.
//
// Its own module because `createIsomorphicFn` picks the branch at build time,
// which is what keeps `@tanstack/react-start/server` out of the client bundle
// — and what makes the client branch something a test has to stand in for.

import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { readCookieValue } from '#/lib/events/location-selection'

export const FEED_VIEW_COOKIE = 'venue-feed-view'

export const readFeedViewCookie = createIsomorphicFn()
  .server((): string | null => {
    try {
      return getCookie(FEED_VIEW_COOKIE) ?? null
    } catch {
      // No request in scope to read a cookie from. A preference is never worth
      // crashing a render over, so every failure reads as "never picked".
      return null
    }
  })
  .client((): string | null => {
    try {
      return readCookieValue(document.cookie, FEED_VIEW_COOKIE)
    } catch {
      return null
    }
  })

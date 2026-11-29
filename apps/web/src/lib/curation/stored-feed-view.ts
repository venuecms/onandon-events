// A separate module because `createIsomorphicFn` picks the branch at build
// time, keeping `@tanstack/react-start/server` out of the client bundle.

import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { readCookieValue } from '#/lib/events/location-selection'

export const FEED_VIEW_COOKIE = 'venue-feed-view'

export const readFeedViewCookie = createIsomorphicFn()
  .server((): string | null => {
    try {
      return getCookie(FEED_VIEW_COOKIE) ?? null
    } catch {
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

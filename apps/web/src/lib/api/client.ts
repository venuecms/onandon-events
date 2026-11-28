import { createIsomorphicFn } from '@tanstack/react-start'
import { createApiClient } from '@onandon/events-api-client'
import { publicApiBaseUrl } from './base-url'
import { ssrApiClient } from './ssr'
import type { ApiClient } from '@onandon/events-api-client'

// How every read and write in this app reaches the backend. There is no
// in-process path left: `api()` is an HTTP client on both sides of hydration,
// and the only difference is where the viewer's cookie comes from.
//
// `createIsomorphicFn` is what splits them, and it splits at build time: the
// server arm and everything it imports are compiled out of the client bundle.
// ./ssr carries the server-only marker so that claim is checked rather than
// trusted — a client import of it fails the build.

// One per tab. The cookie jar is the browser's, so there is no per-request
// state to hold and nothing here varies between calls.
let browser: ApiClient | undefined

function browserApiClient(): ApiClient {
  // `credentials: 'include'` is the whole reason this is not the default
  // client: without it the session cookie never leaves the browser on a
  // cross-origin call, and every viewer-scoped read answers signed out.
  browser ??= createApiClient({
    baseUrl: publicApiBaseUrl(),
    credentials: 'include',
  })
  return browser
}

export const api: () => ApiClient = createIsomorphicFn()
  .client(browserApiClient)
  .server(ssrApiClient)

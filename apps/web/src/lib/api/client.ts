import { createIsomorphicFn } from '@tanstack/react-start'
import { createApiClient } from '@onandon/events-api-client'
import { publicApiBaseUrl } from './base-url'
import { ssrApiClient } from './ssr'
import type { ApiClient } from '@onandon/events-api-client'

// `createIsomorphicFn` compiles the server arm out of the client bundle; ./ssr's
// server-only marker makes a client import of it fail the build.

let browser: ApiClient | undefined

function browserApiClient(): ApiClient {
  // Without it the session cookie never leaves the browser cross-origin.
  browser ??= createApiClient({
    baseUrl: publicApiBaseUrl(),
    credentials: 'include',
  })
  return browser
}

export const api: () => ApiClient = createIsomorphicFn()
  .client(browserApiClient)
  .server(ssrApiClient)

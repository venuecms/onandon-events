import '@tanstack/react-start/server-only'
import { createApiClient } from '@onandon/events-api-client'
import { getRequest, getResponseHeaders } from '@tanstack/react-start/server'
import { apiBaseUrlFrom } from './base-url'
import type { ApiClient } from '@onandon/events-api-client'

// A render has no cookie jar: the viewer's cookie is forwarded from the
// document request, and any Set-Cookie must be copied onto its response.

// `accept-language` drives the locale; without it first-visit documents
// render in English and flip after hydration.
const FORWARDED_HEADERS = ['cookie', 'accept-language']

function forwarded(request: Request): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers[name] = value
  }
  return headers
}

/**
 * Deliberately no fallback to the request's own host: the function receives
 * `http://`, so the https redirect drops the cookie, and a missing rewrite
 * would make this app answer its own call.
 */
function baseUrl(): string {
  const configured = apiBaseUrlFrom(process.env.API_BASE_URL)
  if (!configured) {
    throw new Error(
      'API_BASE_URL is not set, so this render has no API to read from',
    )
  }
  return configured
}

// Keyed by request so nothing outlives the render.
const perRequest = new WeakMap<Request, ApiClient>()

export function ssrApiClient(): ApiClient {
  const request = getRequest()
  const existing = perRequest.get(request)
  if (existing) return existing
  const client = createApiClient({
    baseUrl: baseUrl(),
    headers: () => forwarded(request),
    // The API clears the session cookie when the grant is gone; only this
    // document's response can carry that to the browser.
    onResponse: (response) => {
      // `getSetCookie`, not `get` (which comma-joins). Appended and deduped, not
      // set: several calls per document may each send the same teardown.
      const headers = getResponseHeaders()
      const already = new Set(headers.getSetCookie())
      for (const cookie of response.headers.getSetCookie()) {
        if (already.has(cookie)) continue
        already.add(cookie)
        headers.append('set-cookie', cookie)
      }
    },
  })
  perRequest.set(request, client)
  return client
}

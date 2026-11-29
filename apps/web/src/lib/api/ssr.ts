import '@tanstack/react-start/server-only'
import { createApiClient } from '@onandon/events-api-client'
import { getRequest, getResponseHeaders } from '@tanstack/react-start/server'
import { serviceToken } from '@onandon/events-core/config'
import { clientAddress } from '@onandon/events-core/http/client-address'
import { apiBaseUrlFrom } from './base-url'
import type { ApiClient } from '@onandon/events-api-client'

// The API client an SSR render uses. Server-only, and the marker above is what
// holds that: if the client graph ever reaches this module, `vite build` fails
// naming the import chain rather than shipping a `getRequest` to a browser
// that has no request to get (VEN-841's mechanism, see
// client-safe-imports.test.ts).
//
// The browser's client has an ambient cookie jar and a same-origin or
// CORS-allowed origin. A render has neither: the viewer's cookie belongs to
// the document request being answered, so it is forwarded explicitly, and
// anything the API sets has to be put on that document's own response by hand.

/**
 * Headers of the document request that the API reads for itself.
 *
 * `cookie` is who the viewer is. `accept-language` is the language they asked
 * for — the locale endpoint reads it, so dropping it would render every
 * first-visit document in English and then flip after hydration. Nothing else
 * travels: the service's CSRF check only applies to unsafe methods, which a
 * render never makes, and forwarding more would be handing a third party
 * headers it has no use for.
 */
const FORWARDED_HEADERS = ['cookie', 'accept-language']

/**
 * What identifies this hop, which is a render and not the viewer's browser.
 *
 * The token authorizes nothing — it cannot, since the browser reaches the API
 * through a rewrite that forwards its own headers — and what it buys is the
 * address beside it being believed. Every render of this deployment leaves
 * from the same few egress addresses, so without this the API would count all
 * of them against one rate-limit bucket; with it, a render is counted against
 * the viewer it is answering. Unset, both are dropped rather than sent
 * unsigned, which the API would ignore anyway.
 */
function attribution(request: Request): Record<string, string> {
  const token = serviceToken()
  if (!token) return {}
  const address = clientAddress(request)
  return {
    'x-service-token': token,
    ...(address ? { 'x-client-address': address } : {}),
  }
}

function forwarded(request: Request): Record<string, string> {
  const headers: Record<string, string> = attribution(request)
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers[name] = value
  }
  return headers
}

/**
 * Where a render reaches the API, which a deployment has to say.
 *
 * `API_BASE_URL` first: it is the shortcut the browser cannot take, straight
 * to the service rather than back out through this app's own hostname and the
 * rewrite in front of it. The browser's own origin stands in when that is a
 * real origin, which is the arrangement where the two are separate hosts.
 *
 * Deriving it from the request instead — asking our own hostname and letting
 * the proxy route it — reads like the obvious fallback and is a trap twice
 * over: the request a serverless function receives is `http://`, so the
 * redirect to https strips the viewer's cookie and every read renders
 * signed-out; and with the rewrite missing this app answers its own call,
 * which is a recursion rather than a failed read. So there is no fallback:
 * unconfigured fails loudly, once, naming the variable.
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

// One client per document, not per read: a page makes several calls and each
// would otherwise re-read the environment and rebuild the header bag. Keyed by
// the request object, so nothing outlives the render it belongs to.
const perRequest = new WeakMap<Request, ApiClient>()

export function ssrApiClient(): ApiClient {
  const request = getRequest()
  const existing = perRequest.get(request)
  if (existing) return existing
  const client = createApiClient({
    baseUrl: baseUrl(),
    headers: () => forwarded(request),
    // The session teardown: the API clears `atoll_sid` the moment it finds the
    // atproto grant gone, and this document's response is the only thing that
    // can carry that to the browser. Dropping it is what used to leave the
    // account menu up for the cookie's whole month (VEN-856).
    onResponse: (response) => {
      // `getSetCookie`, not `get`: `get` comma-joins several values into one
      // header no browser parses. And appended onto the document's own
      // headers rather than set — a document makes several calls, and `set`
      // (or `setResponseHeader` with an array, which clears the name first)
      // would leave only the last response's cookie. Deduped, since every
      // call in a render that finds the grant gone sends the same teardown.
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

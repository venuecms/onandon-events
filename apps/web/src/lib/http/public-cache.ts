import '@tanstack/react-start/server-only'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'
import { PUBLIC_CACHE_HEADERS } from '@onandon-events/core/http/public-cache'

// Base path the client posts server-fn RPCs to, injected by the Start plugin.
// The fallback only matters if that ever stops being injected — and it fails
// closed (nothing matches, so nothing is cached) rather than open.
const SERVER_FN_BASE = process.env.TSS_SERVER_FN_BASE ?? '/_serverFn/'

/**
 * Whether a request is one whose answer may be cached at the CDN.
 *
 * A server fn called during SSR runs in-process against the document request,
 * so a header set there lands on the HTML — which carries the signed-in
 * header, the viewer's saved state and the dehydrated payload. Hence the URL
 * check, not the `x-tsr-serverFn` header, which a client can set to poison the
 * cache.
 *
 * This is the half that does not survive the move to Hono, where the prefix
 * means nothing; VEN-1111's per-route cache policy replaces it.
 */
export function isDirectServerFnRequest(url: URL): boolean {
  return url.pathname.startsWith(SERVER_FN_BASE)
}

// Mark the current response publicly cacheable at the CDN. Public,
// session-free reads only.
//
// Two more rules beyond the one above, each of which goes wrong silently:
//
// 1. Nothing that reads the session may call this, even over RPC.
// 2. Call it immediately before returning a known-good answer. Up front, a
//    throw or a not-found pins the error at the edge for the whole window.
export function cachePublicly(): void {
  if (!isDirectServerFnRequest(new URL(getRequest().url))) return
  for (const [header, value] of Object.entries(PUBLIC_CACHE_HEADERS)) {
    setResponseHeader(header, value)
  }
}

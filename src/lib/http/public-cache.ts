import '@tanstack/react-start/server-only'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'

// Base path the client posts server-fn RPCs to, injected by the Start plugin.
// The fallback only matters if that ever stops being injected — and it fails
// closed (nothing matches, so nothing is cached) rather than open.
const SERVER_FN_BASE = process.env.TSS_SERVER_FN_BASE ?? '/_serverFn/'

// Mark the current response publicly cacheable at the CDN. Public,
// session-free reads only.
//
// Two headers, because the stale window must not reach the browser:
// `stale-while-revalidate` is not shared-cache-scoped, so on `Cache-Control`
// beside `max-age=0` a browser would serve its own expired copy for two
// minutes, including on an explicit reload. So `Cache-Control` always
// revalidates and `CDN-Cache-Control` carries the real policy. s-maxage is the
// order of the cron interval, since the index only moves when ingestion runs.
//
// Three rules, each of which goes wrong silently:
//
// 1. Only a direct RPC invocation is cached. A server fn called during SSR
//    runs in-process against the document request, so a header set there
//    lands on the HTML — which carries the signed-in header, the viewer's
//    saved state and the dehydrated payload. Hence the URL check, not the
//    `x-tsr-serverFn` header, which a client can set to poison the cache.
// 2. Nothing that reads the session may call this, even over RPC.
// 3. Call it immediately before returning a known-good answer. Up front, a
//    throw or a not-found pins the error at the edge for the whole window.
export function cachePublicly(): void {
  if (!new URL(getRequest().url).pathname.startsWith(SERVER_FN_BASE)) return
  setResponseHeader('cache-control', 'public, max-age=0, must-revalidate')
  setResponseHeader(
    'cdn-cache-control',
    'public, s-maxage=30, stale-while-revalidate=120',
  )
}

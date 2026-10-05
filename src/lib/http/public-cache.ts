import '@tanstack/react-start/server-only'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'

// Base path the client posts server-fn RPCs to, injected by the Start plugin.
// The fallback only matters if that ever stops being injected — and it fails
// closed (nothing matches, so nothing is cached) rather than open.
const SERVER_FN_BASE = process.env.TSS_SERVER_FN_BASE ?? '/_serverFn/'

// Mark the current response publicly cacheable at the CDN. For the public,
// session-free reads only: they answer the same bytes to every viewer, so the
// edge can serve a repeat request outright.
//
// The policy is split across two headers because the stale window must not
// reach the browser. `stale-while-revalidate` is not shared-cache-scoped, so
// putting it on `Cache-Control` next to `max-age=0` would let a browser serve
// its own expired copy for two minutes — including on an explicit reload or a
// react-query refetch, which is precisely the staleness react-query is
// supposed to own. So: `Cache-Control` tells the browser to always
// revalidate, and `CDN-Cache-Control` carries the real policy for shared
// caches (Vercel's edge honours it, as does any other intermediary). s-maxage
// is the order of the cron interval, since the index only moves when
// ingestion runs.
//
// Three rules, each of which has a way of going wrong silently.
//
// 1. Only a direct RPC invocation is cached. A server fn called during SSR
//    runs *in-process* against the document request (createSsrRpc resolves the
//    handler and calls it — there is no second HTTP hop), so a header set
//    there lands on the HTML. That document is emphatically not public: it
//    carries the signed-in site header, the viewer's RSVP/saved state, and the
//    whole dehydrated query payload. Marking it `public, s-maxage=30` hands
//    one viewer's page to every subsequent visitor for the window. Hence the
//    URL check — not the `x-tsr-serverFn` request header, which a client can
//    set on a document request and poison the cache with.
// 2. Nothing that reads the session may call this, even over RPC — a shared
//    cache entry would serve one viewer's state to the next.
// 3. Call it immediately before returning a known-good answer. Called up
//    front, a thrown handler or a not-found pins an error or an empty result
//    at the edge for the whole window, which is the one failure a cache turns
//    from transient into sticky.
export function cachePublicly(): void {
  if (!new URL(getRequest().url).pathname.startsWith(SERVER_FN_BASE)) return
  setResponseHeader('cache-control', 'public, max-age=0, must-revalidate')
  setResponseHeader(
    'cdn-cache-control',
    'public, s-maxage=30, stale-while-revalidate=120',
  )
}

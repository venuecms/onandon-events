// The CDN cache policy for a public, session-free read — the headers alone,
// with no opinion about how a framework writes them. apps/web's `cachePublicly`
// applies these behind the check that the request is a direct server-fn RPC;
// the Hono service of VEN-1111 applies the same pair behind a per-route policy,
// which is what replaces that check once `/_serverFn/` means nothing.
//
// Two headers, because the stale window must not reach the browser:
// `stale-while-revalidate` is not shared-cache-scoped, so on `Cache-Control`
// beside `max-age=0` a browser would serve its own expired copy for two
// minutes, including on an explicit reload. So `Cache-Control` always
// revalidates and `CDN-Cache-Control` carries the real policy. s-maxage is the
// order of the cron interval, since the index only moves when ingestion runs.
export const PUBLIC_CACHE_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'cdn-cache-control': 'public, s-maxage=30, stale-while-revalidate=120',
}

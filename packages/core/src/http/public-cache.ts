// `stale-while-revalidate` must stay off `Cache-Control`: it isn't
// shared-cache-scoped, so a browser would serve its own expired copy.
export const PUBLIC_CACHE_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'cdn-cache-control': 'public, s-maxage=30, stale-while-revalidate=120',
}

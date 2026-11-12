// How long a page's data stays in the browser after leaving it, matching the
// router's own 30-minute match cache: within it, coming back paints at once.
export const QUERY_GC_TIME = 30 * 60_000

// Public reads churn on ingestion timescales, and the server caches them for
// this long anyway (see CACHE_TTL_SECONDS in src/lib/cache.ts), so refetching
// sooner mostly returns the same bytes.
export const PUBLIC_READ_STALE_TIME = 2 * 60_000

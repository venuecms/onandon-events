// How long a page's data stays in the browser after leaving it, matching the
// router's own 30-minute match cache: within it, coming back paints at once.
export const QUERY_GC_TIME = 30 * 60_000

// Public reads churn on ingestion timescales, and the server caches them for
// this long anyway (see CACHE_TTL_SECONDS in src/lib/cache.ts), so refetching
// sooner mostly returns the same bytes.
export const PUBLIC_READ_STALE_TIME = 2 * 60_000

// Every queryFn in this app takes react-query's `signal` and hands it to the
// API client, which has two consequences worth knowing together.
//
// The one it is for: `cancelQueries` actually stops a read. The curation and
// viewer-state writes cancel before they patch, because a read that started
// before the write would land afterwards with the pre-write state — and losing
// an RSVP's rkey that way is how the next click mints a duplicate record
// (VEN-845). Against a server function that cancel was a no-op.
//
// The one that comes with it: query-core reverts a query whose last observer
// unmounts mid-read, so leaving a page before its read lands discards it
// instead of filling the cache. A back-navigation then re-reads. That is the
// right trade — a correct write beats a warm cache — but it is why a fast
// in-and-out on a slow page paints a skeleton twice.

export const QUERY_GC_TIME = 30 * 60_000

// The server caches public reads this long anyway (CACHE_TTL_SECONDS).
export const PUBLIC_READ_STALE_TIME = 2 * 60_000

// Every queryFn passes react-query's `signal` to the client, so `cancelQueries`
// really stops a read (writes cancel before patching, or a stale read lands
// after them) — and leaving a page mid-read discards it instead of caching it.

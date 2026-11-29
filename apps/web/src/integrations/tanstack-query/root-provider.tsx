import { QueryClient, isServer } from '@tanstack/react-query'
import { isStatedByApi } from '@onandon/events-api-client'
import { QUERY_GC_TIME } from '#/lib/query-cache'

const RETRIES = 3

/**
 * Whether a failed read is worth asking again for.
 *
 * react-query's default retries everything three times, which on a refusal the
 * API means is both pointless and harmful: a 429 retried turns one request
 * over the rate limit into four, and a page's worth of queries into a burst
 * that spends the next window's budget too. A 4xx the service *stated* is it
 * saying something about this request, so repeating it unchanged can only fail
 * again.
 *
 * `isStatedByApi`, not `isApiError`: a 4xx from something in front of the
 * service — a rewrite missing mid-deploy, a proxy's own error page — arrives
 * as `http_error` and means this request never got there, which is exactly the
 * case a retry is for. Treating it as stated would turn one broken route into
 * every page reporting its data as gone.
 */
function shouldRetry(failureCount: number, error: Error): boolean {
  if (isStatedByApi(error) && error.status >= 400 && error.status < 500) {
    return false
  }
  return failureCount < RETRIES
}

export function getContext() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        // useSuspenseQuery suspends only on an empty entry, so an entry that
        // survives leaving a page is what lets coming back paint at once and
        // revalidate behind the render. The server keeps react-query's own
        // default: its client lasts one request, and a finite time would hold
        // a timer open per query.
        gcTime: isServer ? Infinity : QUERY_GC_TIME,
        // Returning to the tab is not a new visit. A deeply scrolled infinite
        // query would otherwise re-read every loaded page, serially.
        refetchOnWindowFocus: false,
      },
    },
  })

  return {
    queryClient,
  }
}
export default function TanstackQueryProvider() {}

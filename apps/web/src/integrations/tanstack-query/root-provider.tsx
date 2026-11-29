import { QueryClient, isServer } from '@tanstack/react-query'
import { isStatedByApi } from '@onandon/events-api-client'
import { QUERY_GC_TIME } from '#/lib/query-cache'

const RETRIES = 3

// A 4xx the API stated will fail again (a retried 429 spends more budget). A
// 4xx from a proxy in front never reached the API, so that one is retried.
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

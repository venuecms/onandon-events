import { QueryClient, isServer } from '@tanstack/react-query'
import { QUERY_GC_TIME } from '#/lib/query-cache'

export function getContext() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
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

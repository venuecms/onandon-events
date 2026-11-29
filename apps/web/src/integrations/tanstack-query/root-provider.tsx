import { QueryClient, isServer } from '@tanstack/react-query'
import { QUERY_GC_TIME } from '#/lib/query-cache'

export function getContext() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // The server keeps the default: its client lasts one request, and a
        // finite gcTime holds a timer per query.
        gcTime: isServer ? Infinity : QUERY_GC_TIME,
        refetchOnWindowFocus: false,
      },
    },
  })

  return {
    queryClient,
  }
}
export default function TanstackQueryProvider() {}

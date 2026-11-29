import { createFileRoute } from '@tanstack/react-router'
import { movedToApi } from '#/lib/api/moved'

// Served by apps/api; kept here because existing subscribers poll this URL.
export const Route = createFileRoute('/api/feed.xml')({
  server: {
    handlers: {
      GET: ({ request }) => movedToApi(request),
      HEAD: ({ request }) => movedToApi(request),
    },
  },
})

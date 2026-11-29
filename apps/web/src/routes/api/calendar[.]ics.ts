import { createFileRoute } from '@tanstack/react-router'
import { movedToApi } from '#/lib/api/moved'

// Served by apps/api; kept here because existing subscriptions poll this URL.
export const Route = createFileRoute('/api/calendar.ics')({
  server: {
    handlers: {
      GET: ({ request }) => movedToApi(request),
      HEAD: ({ request }) => movedToApi(request),
    },
  },
})

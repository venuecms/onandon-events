import { createFileRoute } from '@tanstack/react-router'
import { movedToApi } from '#/lib/api/moved'

// As with the calendar next door: the feed is built and served by apps/api,
// and what remains here is the address readers already subscribed to.
export const Route = createFileRoute('/api/feed.xml')({
  server: {
    handlers: {
      GET: ({ request }) => movedToApi(request),
      HEAD: ({ request }) => movedToApi(request),
    },
  },
})

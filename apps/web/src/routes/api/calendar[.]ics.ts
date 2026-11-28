import { createFileRoute } from '@tanstack/react-router'
import { movedToApi } from '#/lib/api/moved'

// The calendar itself is the API's (@onandon/events-core/calendar/ics, served by
// apps/api). What stays here is the address: a subscription polls the URL it
// was handed when it was created, and this app's origin is where every one of
// those was handed out.
export const Route = createFileRoute('/api/calendar.ics')({
  server: {
    handlers: {
      GET: ({ request }) => movedToApi(request),
      HEAD: ({ request }) => movedToApi(request),
    },
  },
})

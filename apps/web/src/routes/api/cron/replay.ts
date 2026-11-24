import { createFileRoute } from '@tanstack/react-router'
import { forceReplay } from '@onandon-events/core/events/jetstream'
import { cronSecret } from '@onandon-events/core/config'
import { bearerAuthorized } from '@onandon-events/core/http/bearer-auth'

export const Route = createFileRoute('/api/cron/replay')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = cronSecret()
        if (secret && !bearerAuthorized(request, secret)) {
          return Response.json({ error: 'unauthorized' }, { status: 401 })
        }
        const result = await forceReplay()
        // A stage that failed must show up as a failed invocation, not an
        // ok response — Vercel's cron log is the only signal that the ingest
        // pipeline is broken.
        return Response.json(result, { status: result.ok ? 200 : 500 })
      },
    },
  },
})

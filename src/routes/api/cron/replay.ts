import { createFileRoute } from '@tanstack/react-router'
import { forceReplay } from '#/lib/events/jetstream'

export const Route = createFileRoute('/api/cron/replay')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET
        if (secret) {
          const auth = request.headers.get('authorization')
          if (auth !== `Bearer ${secret}`) {
            return Response.json({ error: 'unauthorized' }, { status: 401 })
          }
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

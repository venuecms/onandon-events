import { createRoute, z } from '@hono/zod-openapi'
import { forceReplay } from '@atoll/core/events/jetstream'
import { ApiError, problemSchema } from '../errors.ts'
import { requireCronSecret } from '../middleware/cron.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// The ingest replay, on a schedule. `maxDuration: 300` in vercel.json applies
// to `api/cron/replay.ts`, the second Vercel entry that exists so this route
// gets five minutes without every request getting them.

const replaySchema = z
  .object({
    ok: z.literal(true),
    ranMs: z.number().int(),
    cursorMs: z.number().int().nullable(),
    eventCount: z.number().int(),
    collections: z.array(z.string()),
    // Set when another run holds the ingest lease, which is the ordinary
    // outcome of two schedules overlapping rather than a failure.
    skipped: z.string().optional(),
    healed: z.string().optional(),
  })
  .openapi('ReplayReport')

export const replayRoute = createRoute({
  method: 'get',
  path: '/api/cron/replay',
  tags: ['service'],
  summary: 'Run the ingest replay',
  middleware: [requireCronSecret()],
  responses: {
    200: {
      description: 'Every stage ran, or stood down behind a held lease',
      content: { 'application/json': { schema: replaySchema } },
    },
    401: {
      description: 'The cron bearer token is missing or wrong',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
    500: {
      description: 'A stage failed',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
  },
})

export function replayHandler(
  replayFn: typeof forceReplay = forceReplay,
): RouteHandler<typeof replayRoute, ApiEnv> {
  return async (c) => {
    const result = await replayFn()
    if (!result.ok) {
      // A stage that failed must show up as a failed invocation, not an ok
      // response — Vercel's cron log is the only signal that the ingest
      // pipeline is broken.
      //
      // The stage *names* reach the response; their messages only reach the
      // log. apps/web returned the whole report, which on a store failure is
      // a pg error naming the host and the role, and this route answers
      // unauthenticated whenever CRON_SECRET is unset.
      const stages = Object.keys(result.failed ?? {})
      console.error('[cron/replay] ingest failed', result)
      throw new ApiError(
        500,
        'ingest_failed',
        `ingest stages failed: ${stages.join(', ') || 'unknown'}`,
      )
    }
    return c.json({ ...result, ok: true as const }, 200, {
      'cache-control': 'no-store',
    })
  }
}

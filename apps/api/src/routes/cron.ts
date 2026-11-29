import { createRoute, z } from '@hono/zod-openapi'
import { forceReplay } from '@onandon/events-core/events/jetstream'
import { ApiError } from '../errors.ts'
import { problem } from './viewer-route.ts'
import { requireCronSecret } from '../middleware/cron.ts'
import { CRON_SECRET_REQUIRED } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Runs for minutes; a host that caps request duration is told so in `src/deploy/`.

const replaySchema = z
  .object({
    ok: z.literal(true),
    ranMs: z.number().int(),
    cursorMs: z.number().int().nullable(),
    eventCount: z.number().int(),
    collections: z.array(z.string()),
    // Another run held the ingest lease: overlapping schedules, not a failure.
    skipped: z.string().optional(),
    healed: z.string().optional(),
  })
  .openapi('ReplayReport')

export const replayRoute = createRoute({
  method: 'get',
  path: '/api/cron/replay',
  tags: ['service'],
  security: CRON_SECRET_REQUIRED,
  summary: 'Run the ingest replay',
  middleware: [requireCronSecret()],
  responses: {
    200: {
      description: 'Every stage ran, or stood down behind a held lease',
      content: { 'application/json': { schema: replaySchema } },
    },
    401: problem(401, 'The cron bearer token is missing or wrong', {
      detail: 'A valid cron bearer token is required',
    }),
    // No detail, like every 5xx here: the report names a pg host and a role.
    500: problem(500, 'A stage failed', { code: 'ingest_failed' }),
  },
})

export function replayHandler(
  replayFn: typeof forceReplay = forceReplay,
): RouteHandler<typeof replayRoute, ApiEnv> {
  return async (c) => {
    const result = await replayFn()
    if (!result.ok) {
      // A failed stage must fail the invocation: pg_net lets the schedule succeed once queued, so the function
      // log is the only signal. The report goes only there, since it can name a pg host and role.
      console.error('[cron/replay] ingest failed', result)
      throw new ApiError(500, 'ingest_failed', 'the ingest run did not finish')
    }
    return c.json({ ...result, ok: true as const }, 200, {
      'cache-control': 'no-store',
    })
  }
}

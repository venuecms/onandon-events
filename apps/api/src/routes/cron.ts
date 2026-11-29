import { createRoute, z } from '@hono/zod-openapi'
import { forceReplay } from '@onandon/events-core/events/jetstream'
import { ApiError } from '../errors.ts'
import { RATE_LIMIT_PROBLEM, problem } from './viewer-route.ts'
import { requireCronSecret } from '../middleware/cron.ts'
import { CRON_SECRET_REQUIRED } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// The ingest replay, on a schedule: a pg_cron job calls this path every five
// minutes. It can run for minutes, which a host that caps a request's duration
// has to be told about — `src/deploy/` is where that lives, since nothing here
// should know whether there is a cap.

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
    // Reachable here too: the rate limiter exempts a caller that presents the
    // secret, so one that does not is counted like any other.
    ...RATE_LIMIT_PROBLEM,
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
      // A stage that failed must show up as a failed invocation, not an ok
      // response — the function log is the only signal that the ingest
      // pipeline is broken. The pg_cron job that calls this cannot be: pg_net
      // answers asynchronously, so the schedule succeeds the moment the
      // request is queued.
      //
      // Which stage, and what it said, reach the log alone: a 5xx withholds
      // its detail, and apps/web returned the whole report — on a store
      // failure a pg error naming the host and the role, from a route that
      // answers unauthenticated whenever CRON_SECRET is unset.
      console.error('[cron/replay] ingest failed', result)
      throw new ApiError(500, 'ingest_failed', 'the ingest run did not finish')
    }
    return c.json({ ...result, ok: true as const }, 200, {
      'cache-control': 'no-store',
    })
  }
}

import { createRoute, z } from '@hono/zod-openapi'
import { getDb } from '@onandon/events-core/db/client'
import { failFastRedisClient } from '@onandon/events-core/redis'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'
import { RATE_LIMIT_PROBLEM } from './viewer-route.ts'

// Shallow on purpose: one round trip to each dependency and no store read. A
// health check that exercises the app is a health check that fails when a
// feature does, and a load balancer then pulls an instance that was serving
// everything else fine.
export const HEALTH_TIMEOUT_MS = 2_000

// The db probe's own budget, and it belongs to the query: a managed Postgres
// that has scaled to zero answers its first connection in seconds, `getDb()`
// only constructs a pool, and pg dials per query. An instance still waiting on
// that resume genuinely cannot serve yet.
export const HEALTH_DB_TIMEOUT_MS = 10_000

const checkSchema = z.object({
  status: z.enum(['ok', 'down', 'skipped']),
  detail: z.string().optional(),
})

const healthSchema = z
  .object({
    status: z.enum(['ok', 'degraded', 'down']),
    checks: z.object({ db: checkSchema, redis: checkSchema }),
  })
  .openapi('Health')

type Check = z.infer<typeof checkSchema>

export interface RedisPing {
  ping: () => Promise<unknown>
}

export interface HealthProbes {
  /**
   * Defaults to a fail-fast client of this probe's own — core's three clients
   * expose no ping and have deliberately different failure postures, so this
   * proves redis is reachable rather than that any one of them is healthy.
   * The db probe needs no seam: `getDb()` reads the globalThis one.
   */
  getRedis?: () => Promise<RedisPing | null>
}

const defaultRedis = failFastRedisClient('health')

function withTimeout<T>(
  work: Promise<T>,
  label: string,
  budgetMs: number,
): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${label} did not answer in ${budgetMs}ms`)),
        budgetMs,
      )
      timer.unref()
    }),
  ])
}

// The caught error is logged, never returned: this endpoint is public and
// unauthenticated, and a pg failure's message carries the host and the role it
// tried to authenticate as. Same rule `toProblem` applies to a 5xx.
function down(label: string, error: unknown): Check {
  console.error(`[healthz] ${label} probe failed`, error)
  return { status: 'down', detail: 'did not answer' }
}

async function checkDb(): Promise<Check> {
  try {
    const db = await getDb()
    if (!db) return { status: 'down', detail: 'DATABASE_URL is not configured' }
    // Still one round trip and still no store read — `to_regclass` answers
    // from the catalog and returns null rather than raising. What it buys is
    // the one way a reachable database cannot serve: nobody ran
    // `supabase db push` against it. The service stopped migrating when
    // Supabase took that over, so a deploy can land ahead of its schema, and
    // `select 1` would call that healthy while every read 500s.
    const { rows } = await withTimeout(
      db.query<{ present: boolean }>(
        `select to_regclass('public.events') is not null as present`,
      ),
      'postgres',
      HEALTH_DB_TIMEOUT_MS,
    )
    if (!rows[0]?.present) {
      return { status: 'down', detail: 'the event store schema is not present' }
    }
    return { status: 'ok' }
  } catch (error) {
    return down('postgres', error)
  }
}

async function checkRedis(
  getRedis: () => Promise<RedisPing | null>,
): Promise<Check> {
  try {
    const client = await withTimeout(getRedis(), 'redis', HEALTH_TIMEOUT_MS)
    if (!client)
      return { status: 'skipped', detail: 'REDIS_URL is not configured' }
    await withTimeout(
      Promise.resolve(client.ping()),
      'redis',
      HEALTH_TIMEOUT_MS,
    )
    return { status: 'ok' }
  } catch (error) {
    return down('redis', error)
  }
}

// Postgres is the event store, so no connection means this instance cannot
// serve and must leave the rotation. Redis holds the activity log, sessions
// and a cache: losing it degrades features rather than the service, and
// answering 503 for it would pull every instance out over a blip while the
// read path was fine. So a dead redis is `degraded` — reported, and still 200.
function overall(db: Check, redis: Check): 'ok' | 'degraded' | 'down' {
  if (db.status !== 'ok') return 'down'
  return redis.status === 'down' ? 'degraded' : 'ok'
}

export const healthRoute = createRoute({
  method: 'get',
  path: '/healthz',
  tags: ['service'],
  security: PUBLIC,
  summary: 'Liveness and dependency check',
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description: 'The instance can serve; redis may be degraded',
      content: { 'application/json': { schema: healthSchema } },
    },
    503: {
      description: 'A required dependency did not answer',
      content: { 'application/json': { schema: healthSchema } },
    },
  },
})

export function healthHandler(
  probes: HealthProbes = {},
): RouteHandler<typeof healthRoute, ApiEnv> {
  const getRedis = probes.getRedis ?? defaultRedis
  return async (c) => {
    const [db, redis] = await Promise.all([checkDb(), checkRedis(getRedis)])
    const status = overall(db, redis)
    return c.json(
      { status, checks: { db, redis } } as const,
      status === 'down' ? 503 : 200,
      {
        'cache-control': 'no-store',
      },
    )
  }
}

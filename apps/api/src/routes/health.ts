import { createRoute, z } from '@hono/zod-openapi'
import { getDb } from '@atoll/core/db/client'
import { failFastRedisClient } from '@atoll/core/redis'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Shallow on purpose: one round trip to each dependency, no store read, no
// migration of its own. A health check that exercises the app is a health
// check that fails when a feature does, and a load balancer then pulls an
// instance that was serving everything else fine.
export const HEALTH_TIMEOUT_MS = 2_000

const checkSchema = z.object({
  status: z.enum(['ok', 'down', 'skipped']),
  detail: z.string().optional(),
})

const healthSchema = z
  .object({
    status: z.enum(['ok', 'down']),
    checks: z.object({ db: checkSchema, redis: checkSchema }),
  })
  .openapi('Health')

type Check = z.infer<typeof checkSchema>

export interface RedisPing {
  ping: () => Promise<unknown>
}

export interface HealthProbes {
  /** Defaults to core's pooled client; the globalThis seam still applies. */
  getRedis?: () => Promise<RedisPing | null>
}

const defaultRedis = failFastRedisClient('health')

function withTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`${label} did not answer in ${HEALTH_TIMEOUT_MS}ms`),
          ),
        HEALTH_TIMEOUT_MS,
      )
      timer.unref()
    }),
  ])
}

function down(error: unknown): Check {
  return {
    status: 'down',
    detail: error instanceof Error ? error.message : String(error),
  }
}

// Postgres is the event store, so no connection is a failure. Redis holds the
// activity log, sessions and a cache — losing it degrades features rather than
// the service, and a deployment without one is a supported configuration.
async function checkDb(): Promise<Check> {
  try {
    const db = await withTimeout(getDb(), 'postgres')
    if (!db) return { status: 'down', detail: 'DATABASE_URL is not configured' }
    await withTimeout(db.query('select 1'), 'postgres')
    return { status: 'ok' }
  } catch (error) {
    return down(error)
  }
}

async function checkRedis(
  getRedis: () => Promise<RedisPing | null>,
): Promise<Check> {
  try {
    const client = await withTimeout(getRedis(), 'redis')
    if (!client)
      return { status: 'skipped', detail: 'REDIS_URL is not configured' }
    await withTimeout(Promise.resolve(client.ping()), 'redis')
    return { status: 'ok' }
  } catch (error) {
    return down(error)
  }
}

export const healthRoute = createRoute({
  method: 'get',
  path: '/healthz',
  tags: ['service'],
  summary: 'Liveness and dependency check',
  responses: {
    200: {
      description: 'Every dependency answered',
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
    const status = db.status === 'ok' && redis.status !== 'down' ? 'ok' : 'down'
    return c.json(
      { status, checks: { db, redis } } as const,
      status === 'ok' ? 200 : 503,
      {
        'cache-control': 'no-store',
      },
    )
  }
}

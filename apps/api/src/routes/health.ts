import { createRoute, z } from '@hono/zod-openapi'
import { getDb } from '@onandon/events-core/db/client'
import { failFastRedisClient } from '@onandon/events-core/redis'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Shallow on purpose: a check that exercises features fails with them, and the balancer pulls a serving instance.
export const HEALTH_TIMEOUT_MS = 2_000

// The query's own budget: a scaled-to-zero Postgres takes seconds to answer the first connection pg dials.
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
  /** Defaults to a fail-fast client of its own: core's redis clients expose no ping. */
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

// Never returned: a pg failure's message names the host and role, and this endpoint is public.
function down(label: string, error: unknown): Check {
  console.error(`[healthz] ${label} probe failed`, error)
  return { status: 'down', detail: 'did not answer' }
}

async function checkDb(): Promise<Check> {
  try {
    const db = await getDb()
    if (!db) return { status: 'down', detail: 'DATABASE_URL is not configured' }
    // `to_regclass` reads the catalog: it catches a reachable database nobody pushed the schema to, which `select 1` calls healthy.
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

// A dead redis is `degraded` and still 200: it costs features, and a 503 would pull every instance over a blip.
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

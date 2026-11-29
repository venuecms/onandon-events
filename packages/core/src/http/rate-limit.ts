import { environmentKey, failFastRedisClient } from '../redis.ts'

// Fixed window: the window number is in the key, so buckets expire themselves
// and one INCR is the whole read. Not an authorization check — the subject is
// whatever the caller claims.

/** Increments the window's counter; `null` when redis cannot answer. */
export type RateCounter = (key: string, ttlMs: number) => Promise<number | null>

export interface RateLimitDecision {
  allowed: boolean
  /** False when the budget is off or uncountable: publish no RateLimit-* headers then. */
  counted: boolean
  limit: number
  remaining: number
  resetSeconds: number
}

export interface RateLimitRequest {
  bucket: string
  subject: string
  /** Requests allowed per window. Zero or less turns the budget off. */
  limit: number
  windowMs: number
  now?: number
  count?: RateCounter
}

// Outlives the window despite clock skew between instances.
const TTL_FACTOR = 2

// A slower answer counts as none and the request passes.
const COUNTER_TIMEOUT_MS = 250

const getRateRedisClient = failFastRedisClient('ratelimit')

// Slot 0 is INCR's reply; slot 1 is pExpire's boolean, which reads as 1.
export function countFromReplies(replies: Array<unknown>): number | null {
  const value = Number(replies[0])
  return Number.isFinite(value) ? value : null
}

/** Fails open for a missing, failing or slow redis. */
export const redisRateCounter: RateCounter = async (key, ttlMs) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const increment = async (): Promise<number | null> => {
      const redis = await getRateRedisClient()
      if (!redis) return null
      const replies = await redis
        .multi()
        .incr(key)
        .pExpire(key, Math.ceil(ttlMs))
        .exec()
      return countFromReplies(replies)
    }
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), COUNTER_TIMEOUT_MS)
    })
    return await Promise.race([increment(), timeout])
  } catch (error) {
    console.error('[ratelimit] the counter failed open', error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Environment-scoped, unlike the geocoder's gate: a preview sharing the redis
// URL must not spend production's budget.
export async function consumeRateToken({
  bucket,
  subject,
  limit,
  windowMs,
  now = Date.now(),
  count = redisRateCounter,
}: RateLimitRequest): Promise<RateLimitDecision> {
  const window = Math.floor(now / windowMs)
  const resetSeconds = Math.max(
    1,
    Math.ceil(((window + 1) * windowMs - now) / 1000),
  )
  const uncounted: RateLimitDecision = {
    allowed: true,
    counted: false,
    limit,
    remaining: limit,
    resetSeconds,
  }
  if (limit <= 0) return uncounted

  const spent = await count(
    environmentKey(`ratelimit:${bucket}:${subject}:${window}`),
    windowMs * TTL_FACTOR,
  )
  if (spent === null) return uncounted

  return {
    allowed: spent <= limit,
    counted: true,
    limit,
    remaining: Math.max(0, limit - spent),
    resetSeconds,
  }
}

import { environmentKey, failFastRedisClient } from '../redis.ts'

// A ceiling on how much traffic one caller may send in a window, held in redis
// so every instance of the service counts into the same bucket.
//
// A fixed window rather than a sliding one: the window's number is *in the
// key*, so a bucket expires itself and one `INCR` is the whole read. The cost
// is that a caller can spend two windows' budget across a boundary, which for
// a ceiling against abuse is not worth a sorted set and a trim per request.
//
// What this is not is an authorization check. The subject is whatever the
// caller's headers and cookie say, so the ceiling is per-identity-as-claimed —
// it stops a loop, a hot page and a scraper, not someone deliberately rotating
// what they claim to be.

/**
 * The one redis round trip: increment the window's counter and answer the new
 * value, or `null` when redis cannot say.
 *
 * A seam, so the policy below is testable without a redis and so a caller that
 * already holds a counter can supply it.
 */
export type RateCounter = (key: string, ttlMs: number) => Promise<number | null>

export interface RateLimitDecision {
  allowed: boolean
  /**
   * Whether a counter actually answered. False is a request that passed
   * because the budget is off or because nothing could count it — so a caller
   * publishing `RateLimit-*` headers must not, since a budget it is not
   * enforcing is a number a client would pace itself against for nothing.
   */
  counted: boolean
  limit: number
  /** What is left in this window, floored at zero. */
  remaining: number
  /** Seconds until the window turns over, which is when to retry. */
  resetSeconds: number
}

export interface RateLimitRequest {
  /** The budget's name, so two policies over one subject cannot share a key. */
  bucket: string
  /** Who is spending, as the caller resolved it. */
  subject: string
  /** Requests allowed per window. Zero or less turns the budget off. */
  limit: number
  windowMs: number
  now?: number
  count?: RateCounter
}

// Long enough to outlive the window it belongs to even with a clock skewed
// between instances, short enough that an abandoned bucket is not kept for a
// day.
const TTL_FACTOR = 2

// A gate in front of every request: a slow redis must not add to what a viewer
// waits for, so an answer that late counts as no answer and the request passes.
const COUNTER_TIMEOUT_MS = 250

const getRateRedisClient = failFastRedisClient('ratelimit')

/**
 * The new count out of the pipeline's replies, or null when it does not read
 * as a number.
 *
 * Its own function so a test drives the real slot: `INCR` is queued first, so
 * the count is slot zero, and reading slot one instead would take `pExpire`'s
 * boolean — `Number(true)` is 1, so every caller would look like their first
 * request of the window and nothing would ever be refused.
 */
export function countFromReplies(replies: Array<unknown>): number | null {
  const value = Number(replies[0])
  return Number.isFinite(value) ? value : null
}

/**
 * The redis counter, failing *open* for a missing redis, a failing one and a
 * slow one alike.
 *
 * An outage of our cache must not become an outage of the service: the policy
 * is a ceiling on abuse, and the alternative is refusing every caller because
 * we cannot count them.
 */
export const redisRateCounter: RateCounter = async (key, ttlMs) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const increment = async (): Promise<number | null> => {
      const redis = await getRateRedisClient()
      if (!redis) return null
      // One round trip for both: the counter has to carry a TTL from the
      // moment it exists, or a window whose key is never touched again is kept
      // for ever.
      const replies = await redis
        .multi()
        .incr(key)
        .pExpire(key, Math.ceil(ttlMs))
        .exec()
      return countFromReplies(replies)
    }
    // Cleared in the `finally`: a timer left pending holds a serverless
    // function awake for the rest of its deadline, and strands a callback
    // under fake timers.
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

/**
 * Spend one request of `subject`'s budget and say whether it was there.
 *
 * Scoped by environment, unlike the geocoder's gate: that one holds a ceiling
 * belonging to an egress address a third party sees, where this one protects
 * this deployment's own database and PDS traffic — so a preview sharing the
 * redis URL gets its own buckets rather than spending production's.
 */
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
  // No redis call at all for a budget that is off, so clearing the knob costs
  // nothing rather than counting into a bucket nothing reads.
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

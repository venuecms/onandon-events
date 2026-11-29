import { createHash } from 'node:crypto'
import { createMiddleware } from 'hono/factory'
import { cronSecret, knob } from '@onandon/events-core/config'
import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'
import { bearerAuthorized } from '@onandon/events-core/http/bearer-auth'
import { cookieValue } from '@onandon/events-core/http/cookies'
import { consumeRateToken } from '@onandon/events-core/http/rate-limit'
import { heldByASharedCache } from '../cache-policy.ts'
import { ApiError, problemResponse, toProblem } from '../errors.ts'
import type { RateCounter } from '@onandon/events-core/http/rate-limit'
import type { Context } from 'hono'
import type { ApiEnv } from '../types.ts'

// Fixed, because the knobs are named per-minute.
const WINDOW_MS = 60_000

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

// Its own bucket, not an exemption: each probe hits Postgres and redis.
const HEALTH_PATH = '/healthz'

// Exempt only with a valid, configured secret: this runs before the route's
// own check, which admits everyone while the secret is unset.
const CRON_PATH = '/api/cron/replay'

const MEDIA_PREFIX = '/api/v2/media/'

export interface RateLimitOptions {
  reads?: () => number
  writes?: () => number
  media?: () => number
  count?: RateCounter
  cronSecret?: () => string | undefined
}

type Bucket = 'read' | 'write' | 'media' | 'health'

function bucketFor(method: string, path: string): Bucket {
  if (path === HEALTH_PATH) return 'health'
  if (!SAFE_METHODS.has(method)) return 'write'
  return path.startsWith(MEDIA_PREFIX) ? 'media' : 'read'
}

// Address before cookie: the cookie is unvalidated, so preferring it would
// give anyone a fresh budget per random sid. Read raw, not via the session,
// because touching the session makes `publicCache()` refuse to cache.
function subjectOf(c: Context<ApiEnv>): string | undefined {
  const address = c.var.clientAddress
  if (address !== undefined) return `a:${address}`
  const sid = cookieValue(c.req.header('cookie'), SESSION_COOKIE_NAME)?.trim()
  if (!sid) return undefined
  return `s:${createHash('sha256').update(sid).digest('base64url').slice(0, 22)}`
}

export function rateLimit(options: RateLimitOptions = {}) {
  const reads = options.reads ?? (() => knob('rateLimitReadPerMinute'))
  const writes = options.writes ?? (() => knob('rateLimitWritePerMinute'))
  const media = options.media ?? (() => knob('rateLimitMediaPerMinute'))
  const cronSecretConfigured = options.cronSecret ?? cronSecret

  return createMiddleware<ApiEnv>(async (c, next) => {
    if (c.req.path === CRON_PATH) {
      const secret = cronSecretConfigured()
      if (secret && bearerAuthorized(c.req.raw, secret)) return next()
    }

    // Unidentified callers share no bucket, or one budget would cover every
    // unattributed server render.
    const subject = subjectOf(c)
    if (subject === undefined) return next()

    const bucket = bucketFor(c.req.method, c.req.path)
    const budget = { read: reads, write: writes, media, health: reads }[bucket]
    const decision = await consumeRateToken({
      bucket,
      subject,
      limit: budget(),
      windowMs: WINDOW_MS,
      count: options.count,
    })

    if (!decision.counted) return next()

    const headers = {
      'ratelimit-limit': String(decision.limit),
      'ratelimit-remaining': String(decision.remaining),
      'ratelimit-reset': String(decision.resetSeconds),
    }

    if (!decision.allowed) {
      // posthogCapture never sees this refusal. Log the subject's kind only.
      console.warn(
        `[${c.var.requestId}] rate limited ${c.req.method} ${c.req.path} (${bucket}, ${subject.slice(0, 2)}, limit ${decision.limit})`,
      )
      return problemResponse(
        c,
        toProblem(
          new ApiError(
            429,
            'rate_limited',
            'Too many requests, try again shortly',
          ),
        ),
        { ...headers, 'retry-after': String(decision.resetSeconds) },
      )
    }

    await next()
    // A shared cache would serve this caller's budget to everyone.
    if (heldByASharedCache(c.res.headers)) return
    for (const [header, value] of Object.entries(headers)) {
      c.res.headers.set(header, value)
    }
  })
}

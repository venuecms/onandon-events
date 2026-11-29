import { createHash } from 'node:crypto'
import { createMiddleware } from 'hono/factory'
import { cronSecret, knob } from '@onandon/events-core/config'
import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'
import { cookieValue } from '@onandon/events-core/http/cookies'
import { consumeRateToken } from '@onandon/events-core/http/rate-limit'
import { heldByASharedCache } from '../cache-policy.ts'
import { ApiError, problemResponse, toProblem } from '../errors.ts'
import type { RateCounter } from '@onandon/events-core/http/rate-limit'
import type { Context } from 'hono'
import type { ApiEnv } from '../types.ts'

// A ceiling on how much one caller may send, so a loop, a hot page or a
// scraper cannot spend this deployment's database and PDS budget. Not an
// authorization check and not a correctness guarantee: it fails open wherever
// it cannot count, because our own redis being down is not a reason to refuse
// every caller.

/**
 * The window every budget is expressed in, and the reason the knobs are named
 * per-minute: a budget and its window have to be read as one number, and a
 * window that was also configurable would let the two be set apart.
 */
const WINDOW_MS = 60_000

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Polled by a load balancer on a schedule nobody should have to budget for,
 * and it is the probe that reports whether this service is up at all.
 */
const ALWAYS_EXEMPT = '/healthz'

/**
 * The ingest replay, exempt only while its own bearer check is the gate: it is
 * called by one scheduler and runs for minutes, so a 429 there skips an ingest
 * tick to save a request this service wants. With `CRON_SECRET` unset
 * `requireCronSecret()` warns and lets every caller through, and then this is
 * the only ceiling left on a 300-second function — so the exemption follows
 * the secret rather than the path.
 */
const CRON_PATH = '/api/cron/replay'

/** Proxied bytes, which get a budget of their own — see the knob's comment. */
const MEDIA_PREFIX = '/api/v2/media/'

export interface RateLimitOptions {
  reads?: () => number
  writes?: () => number
  media?: () => number
  count?: RateCounter
  cronSecret?: () => string | undefined
}

/** Which budget a request spends from. */
function bucketFor(method: string, path: string): 'read' | 'write' | 'media' {
  if (!SAFE_METHODS.has(method)) return 'write'
  return path.startsWith(MEDIA_PREFIX) ? 'media' : 'read'
}

/**
 * Who is spending, or undefined when nothing identifies the caller.
 *
 * The **address** first, and the order matters: a session cookie is a value
 * the caller chooses, never validated here, so keying on it in preference
 * would hand anyone a fresh budget per request for the cost of a random
 * `atoll_sid` — the address ceiling would then apply to nobody. The cookie is
 * only the subject where there is no address to use, which is a caller we
 * could otherwise not place at all.
 *
 * It is hashed because the value is a live credential and a redis key is no
 * place for one, and read straight off the header because resolving the viewer
 * would cost a KV read and an OAuth restore and would mark the request as
 * having read the session — which is what `publicCache()` refuses to put CDN
 * headers on, so a limiter that did it would turn edge caching off on every
 * public read.
 */
function subjectOf(c: Context<ApiEnv>): string | undefined {
  const address = c.var.clientAddress
  if (address !== undefined) return `a:${address}`
  // Trimmed and required to be non-empty: `Cookie: atoll_sid=` is a cookie
  // anyone can send, and every caller sending one would otherwise share the
  // hash of the empty string.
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
    if (c.req.path === ALWAYS_EXEMPT) return next()
    if (c.req.path === CRON_PATH && cronSecretConfigured()) {
      return next()
    }

    // Nothing identifies this caller — no session, and no proxy reporting an
    // address. Counting them all into one bucket is the failure worth avoiding:
    // every anonymous server render of a deployment whose front end forgot the
    // forwarded-address header arrives from a handful of egress addresses, and
    // one budget across those would throttle the whole site.
    const subject = subjectOf(c)
    if (subject === undefined) return next()

    const bucket = bucketFor(c.req.method, c.req.path)
    const budget = { read: reads, write: writes, media: media }[bucket]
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
      // The only signal this fired. `posthogCapture` is innermost and never
      // sees a request refused here, deliberately — what it reports is a
      // handler failing — so without this line a limiter throttling real
      // traffic would be invisible. The subject's kind, never the subject: it
      // is an address or the hash of a live credential.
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
    // Never onto a response a shared cache will hold, the way `requestId` is
    // not: the remaining count belongs to the one caller who happened to miss,
    // and every hit until it expires would be served their budget as its own.
    if (heldByASharedCache(c.res.headers)) return
    for (const [header, value] of Object.entries(headers)) {
      c.res.headers.set(header, value)
    }
  })
}

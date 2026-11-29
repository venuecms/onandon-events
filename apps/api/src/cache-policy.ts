import { createMiddleware } from 'hono/factory'
import { PUBLIC_CACHE_HEADERS } from '@onandon/events-core/http/public-cache'
import type { MiddlewareHandler } from 'hono'
import type { ApiEnv } from './types.ts'

// Marking a route public on a request that read the session throws rather than skipping the header:
// the symptom would be one viewer's saved events served to another. Which 2xx answers to keep is the handler's call.

export class PublicCacheViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicCacheViolation'
  }
}

const CACHEABLE_METHODS = new Set(['GET', 'HEAD'])

/** The default `c.var.cachePublicly`: calling it on a route without `publicCache()` throws. */
export const cachePolicy: MiddlewareHandler<ApiEnv> = createMiddleware<ApiEnv>(
  async (c, next) => {
    c.set('cachePublicly', () => {
      throw new PublicCacheViolation(
        `${c.req.method} ${c.req.path} marked its answer cacheable but does not carry publicCache()`,
      )
    })
    await next()
  },
)

/** Covers the caches we don't configure (proxies, bfcache): a session answer with no Cache-Control is heuristically cacheable. */
export function noStore(): MiddlewareHandler<ApiEnv> {
  return createMiddleware<ApiEnv>(async (c, next) => {
    await next()
    c.res.headers.set('cache-control', 'no-store')
  })
}

/** Headers land only on a 2xx the handler vouched for. */
export function publicCache(): MiddlewareHandler<ApiEnv> {
  return createMiddleware<ApiEnv>(async (c, next) => {
    // A box, not a `let`: TS narrows a closure-written local to `false` and reads the check below as dead.
    const vouched = { for: false }
    c.set('cachePublicly', () => {
      vouched.for = true
    })

    await next()

    const sessionRead = c.var.sessionRead
    if (typeof sessionRead !== 'function') {
      throw new PublicCacheViolation(
        'publicCache needs the session middleware to know whether this request read the session',
      )
    }
    if (sessionRead()) {
      throw new PublicCacheViolation(
        `${c.req.method} ${c.req.path} read the viewer's session and may not be cached publicly`,
      )
    }
    // A Set-Cookie is session state, however the handler reached the session.
    if (c.res.headers.has('set-cookie')) {
      throw new PublicCacheViolation(
        `${c.req.method} ${c.req.path} sets a cookie and may not be cached publicly`,
      )
    }
    if (!vouched.for) return
    if (!CACHEABLE_METHODS.has(c.req.method)) return
    if (c.res.status < 200 || c.res.status >= 300) return

    for (const [header, value] of Object.entries(PUBLIC_CACHE_HEADERS)) {
      c.res.headers.set(header, value)
    }
  })
}

import { createMiddleware } from 'hono/factory'
import { PUBLIC_CACHE_HEADERS } from '@atoll/core/http/public-cache'
import type { MiddlewareHandler } from 'hono'
import type { ApiEnv } from './types.ts'

// What replaces `cachePublicly()`'s `/_serverFn/` prefix check, which meant
// "this answer is not the SSR document, so it carries no viewer's state". That
// prefix means nothing here, so the same guarantee is asserted directly: a
// route opts into CDN caching at its definition, and doing so on a request
// that read the session is an error, not a quietly skipped header.
//
// It throws rather than declining, because a public policy on a session-shaped
// answer is a cache-poisoning bug whose symptom is one viewer seeing another's
// saved events — a failure nobody would trace back to a missing header. A
// route that legitimately varies by viewer must not carry this middleware at
// all.

export class PublicCacheViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicCacheViolation'
  }
}

const CACHEABLE_METHODS = new Set(['GET', 'HEAD'])

/**
 * Mark a route's answers publicly cacheable at the CDN.
 *
 * Headers land only on a 2xx: pinning a 404 or a 500 at the edge would hold
 * the error for the whole window, which is the second rule `cachePublicly`
 * carried in prose.
 */
/**
 * The opposite policy, stated rather than left to a default: this answer
 * belongs to one viewer and nothing between us and them may keep a copy.
 *
 * `publicCache` protects the CDN we configure; this protects every cache we do
 * not — a corporate proxy, a browser's bfcache, a `fetch` behind a shared
 * worker. A session-scoped answer with no `Cache-Control` at all is one a
 * heuristic cache is free to store, and the symptom would again be one
 * viewer's saved events served to another.
 */
export function noStore(): MiddlewareHandler<ApiEnv> {
  return createMiddleware<ApiEnv>(async (c, next) => {
    await next()
    c.res.headers.set('cache-control', 'no-store')
  })
}

export function publicCache(): MiddlewareHandler<ApiEnv> {
  return createMiddleware<ApiEnv>(async (c, next) => {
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
    // A cookie on the way out is session state by definition, and the one
    // signal that survives a handler reaching the session some other way.
    if (c.res.headers.has('set-cookie')) {
      throw new PublicCacheViolation(
        `${c.req.method} ${c.req.path} sets a cookie and may not be cached publicly`,
      )
    }
    if (!CACHEABLE_METHODS.has(c.req.method)) return
    if (c.res.status < 200 || c.res.status >= 300) return

    for (const [header, value] of Object.entries(PUBLIC_CACHE_HEADERS)) {
      c.res.headers.set(header, value)
    }
  })
}

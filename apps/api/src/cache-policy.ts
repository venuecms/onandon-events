import { createMiddleware } from 'hono/factory'
import { PUBLIC_CACHE_HEADERS } from '@onandon/events-core/http/public-cache'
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
//
// Which *answers* are worth holding is the handler's call, and `cachePublicly`
// carried that too: an empty feed may be a store ingestion is about to fill, a
// missing event one that lands a second from now, and pinning either at the
// edge outlives the thing it is wrong about by the whole window. So the route
// declares itself public here and the handler says which of its answers to
// keep, exactly as the server fns did.

export class PublicCacheViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicCacheViolation'
  }
}

/**
 * Whether something between us and the viewer may keep this response and serve
 * it to somebody else.
 *
 * What asks is a middleware holding a header that belongs to *one caller* —
 * the rate-limit budget — because on a response the edge keeps, that value is
 * handed to every later caller as their own.
 *
 * Not just `cdn-cache-control`: only `publicCache()` sets that one, and the
 * routes that write their own policy — the media proxy, the ics and RSS
 * documents — say `public, …, s-maxage=…` in plain `Cache-Control` and would
 * slip past a check for it. Erring towards "yes" is the safe direction, since
 * the cost is a header withheld rather than one caller's state pinned at the
 * edge for a day.
 *
 * A response that states *no* policy counts as held too, which is the same
 * rule `noStore()` exists for: a shared cache is free to store what nothing
 * told it not to, and a public read on a cold store is exactly that response.
 * So the question is really "did something say this may not be kept" — only
 * `no-store` and `private` do.
 *
 * `requestId` deliberately keeps its own narrower check: an id is per-request
 * but not per-caller, so a stale one is misleading where this is a leak.
 */
export function heldByASharedCache(headers: Headers): boolean {
  if (headers.has('cdn-cache-control')) return true
  const policy = headers.get('cache-control')?.toLowerCase() ?? ''
  return !policy.includes('no-store') && !policy.includes('private')
}

const CACHEABLE_METHODS = new Set(['GET', 'HEAD'])

/**
 * The default `c.var.cachePublicly`, for every route that is not public.
 *
 * Part of the base chain so the variable is always there to call, and so
 * calling it on a route that forgot `publicCache()` is the loud failure rather
 * than a response that silently never reaches the edge.
 */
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

/**
 * The viewer surface's policy, stated rather than left to a default: this
 * answer belongs to one viewer and nothing between us and them may keep a
 * copy.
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

/**
 * Let a route's handler mark an answer publicly cacheable at the CDN.
 *
 * Headers land only on a 2xx the handler asked to keep: pinning a 404 or a 500
 * at the edge would hold the error for the whole window, which is the second
 * rule `cachePublicly` carried in prose.
 */
export function publicCache(): MiddlewareHandler<ApiEnv> {
  return createMiddleware<ApiEnv>(async (c, next) => {
    // A box rather than a `let`: TypeScript narrows a local to `false` when
    // the only write is inside a closure it cannot see run, which makes the
    // check below read as dead code.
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
    // A cookie on the way out is session state by definition, and the one
    // signal that survives a handler reaching the session some other way.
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

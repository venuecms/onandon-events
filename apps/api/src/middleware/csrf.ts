import { createMiddleware } from 'hono/factory'
import { webOrigins } from '@onandon/events-core/config'
import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'
import { cookieValue } from '@onandon/events-core/http/cookies'
import { requestIsSecure } from '@onandon/events-core/auth/request'
import { forbidden } from '../errors.ts'
import type { ApiEnv } from '../types.ts'

// What apps/web got from `createCsrfMiddleware({ handlerType === 'serverFn' })`
// and cannot get here: that check demands `Sec-Fetch-Site: same-origin`, which
// every legitimate browser call to this service fails once the front end is on
// another origin with `credentials: 'include'`.
//
// The rule that replaces it is the one that was actually being enforced: a
// request may act with the viewer's ambient authority only if a page the
// deployment trusts sent it. So the check applies exactly when a mutation
// carries the session cookie, and the allowlist is the one CORS reads — an
// origin CORS permits and this rejects is a feature that half works.
//
// Two consequences, both deliberate:
//
//  - `/oauth/callback` and `/api/cron/replay` need no exemption. The first is
//    a top-level GET whose `state` parameter is its own anti-forgery token;
//    the second is a bearer-authenticated GET that never reads the cookie.
//  - A mutation with no cookie is anonymous, so there is no ambient authority
//    to borrow and nothing to protect. When token auth arrives it must bring
//    its own answer here rather than inheriting this skip.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function originOf(value: string | undefined): string | null {
  if (!value) return null
  const origin = URL.parse(value)?.origin
  return origin && origin !== 'null' ? origin : null
}

// The request's own origin, as the browser saw it. Not `URL.parse(c.req.url)
// .origin`: behind a proxy that terminates TLS the request reaching this
// process is plain http, so that would trust `http://host` while the browser
// sends `Origin: https://host` — and every same-origin mutation 403s.
function selfOrigin(request: Request): string | null {
  const host = URL.parse(request.url)?.host
  if (!host) return null
  return `${requestIsSecure(request) ? 'https' : 'http'}://${host}`
}

export function csrfProtection(allowed: () => Array<string> = webOrigins) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next()
    const cookie = c.req.header('cookie')
    if (cookieValue(cookie, SESSION_COOKIE_NAME) === undefined) return next()

    const trusted = new Set(
      [...allowed(), selfOrigin(c.req.raw)].filter(Boolean),
    )
    const origin = originOf(c.req.header('origin'))
    if (origin) {
      if (trusted.has(origin)) return next()
      throw forbidden(`Origin ${origin} may not make this request`)
    }
    // No `Origin`, which a same-origin form post can legitimately omit.
    if (c.req.header('sec-fetch-site') === 'same-origin') return next()
    const referer = originOf(c.req.header('referer'))
    if (referer && trusted.has(referer)) return next()

    throw forbidden(
      'A cookie-authenticated request must carry an Origin, Sec-Fetch-Site or Referer this deployment trusts',
    )
  })
}

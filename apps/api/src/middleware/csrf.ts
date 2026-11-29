import { createMiddleware } from 'hono/factory'
import { webOrigins } from '@onandon/events-core/config'
import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'
import { cookieValue } from '@onandon/events-core/http/cookies'
import { requestIsSecure } from '@onandon/events-core/auth/request'
import { forbidden } from '../errors.ts'
import type { ApiEnv } from '../types.ts'

// A cookie-bearing mutation must come from a `WEB_ORIGINS` origin, the same allowlist CORS reads. With no
// cookie there is no ambient authority to borrow, so the cron and OAuth callback need no exemption; token
// auth, when it arrives, must bring its own check rather than inherit this skip.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function originOf(value: string | undefined): string | null {
  if (!value) return null
  const origin = URL.parse(value)?.origin
  return origin && origin !== 'null' ? origin : null
}

// Not the request URL's origin: behind a TLS-terminating proxy that says `http://` while the browser sends `https://`.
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

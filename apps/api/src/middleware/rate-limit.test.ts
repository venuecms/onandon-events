import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { errorHandler } from '../errors.ts'
import { rateLimit } from './rate-limit.ts'
import { serviceTokenMiddleware } from './service-token.ts'
import type { RateCounter } from '@onandon/events-core/http/rate-limit'
import type { ApiEnv } from '../types.ts'

const SESSION = 'atoll_sid=abc'
const ADDRESS = { 'x-real-ip': '203.0.113.7' }

/** A counter with no redis: every key's tally, in order of first touch. */
function counting() {
  const keys = new Map<string, number>()
  const count: RateCounter = async (key) => {
    const next = (keys.get(key) ?? 0) + 1
    keys.set(key, next)
    return next
  }
  return { count, keys }
}

function app(
  options: {
    reads?: number
    writes?: number
    count?: RateCounter
    cronSecret?: () => string | undefined
  } = {},
) {
  const instance = new Hono<ApiEnv>()
  instance.onError(errorHandler)
  instance.use(serviceTokenMiddleware(() => undefined))
  instance.use(
    rateLimit({
      reads: () => options.reads ?? 2,
      writes: () => options.writes ?? 2,
      count: options.count ?? counting().count,
      cronSecret: options.cronSecret ?? (() => 'a-cron-secret'),
    }),
  )
  // `no-store`, as the viewer surface carries: the budget headers are
  // withheld from anything a shared cache may keep.
  instance.use(async (c, next) => {
    await next()
    if (!c.res.headers.has('cache-control')) {
      c.res.headers.set('cache-control', 'no-store')
    }
  })
  instance.get('/healthz', (c) => c.text('ok'))
  instance.get('/api/cron/replay', (c) => c.text('replayed'))
  instance.get('/v1/events', (c) => c.text('read'))
  instance.post('/v1/events', (c) => c.text('wrote'))
  return instance
}

async function request(
  instance: Hono<ApiEnv>,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return instance.request(`https://api.example${path}`, {
    ...init,
    headers: { ...ADDRESS, ...(init.headers ?? {}) },
  })
}

describe('rateLimit', () => {
  it('lets a caller through up to the budget and refuses the next', async () => {
    const instance = app({ reads: 2, count: counting().count })

    expect((await request(instance, '/v1/events')).status).toBe(200)
    expect((await request(instance, '/v1/events')).status).toBe(200)
    expect((await request(instance, '/v1/events')).status).toBe(429)
  })

  it('answers a refusal as a problem document a client can branch on', async () => {
    const instance = app({ reads: 1 })
    await request(instance, '/v1/events')

    const response = await request(instance, '/v1/events')

    expect(response.status).toBe(429)
    expect(response.headers.get('content-type')).toContain(
      'application/problem+json',
    )
    expect(await response.json()).toMatchObject({
      status: 429,
      code: 'rate_limited',
    })
  })

  // A client told only "too many" has to guess when to come back, and guessing
  // means retrying straight into the same closed gate.
  it('says when the window reopens, and what the budget was', async () => {
    const instance = app({ reads: 1 })
    await request(instance, '/v1/events')

    const response = await request(instance, '/v1/events')

    expect(response.headers.get('ratelimit-limit')).toBe('1')
    expect(response.headers.get('ratelimit-remaining')).toBe('0')
    expect(Number(response.headers.get('ratelimit-reset'))).toBeGreaterThan(0)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('tells a caller what is left of the budget it is still inside', async () => {
    const response = await request(app({ reads: 5 }), '/v1/events')

    expect(response.status).toBe(200)
    expect(response.headers.get('ratelimit-limit')).toBe('5')
    expect(response.headers.get('ratelimit-remaining')).toBe('4')
  })

  // Two budgets, so a viewer who has spent a page's worth of reads can still
  // save an event.
  it('spends reads and mutations from separate budgets', async () => {
    const instance = app({ reads: 1, writes: 1 })
    await request(instance, '/v1/events')

    expect((await request(instance, '/v1/events')).status).toBe(429)
    expect(
      (await request(instance, '/v1/events', { method: 'POST' })).status,
    ).toBe(200)
  })

  it('counts two addresses apart', async () => {
    const instance = app({ reads: 1 })
    await request(instance, '/v1/events')

    const other = await instance.request('https://api.example/v1/events', {
      headers: { 'x-real-ip': '198.51.100.9' },
    })

    expect(other.status).toBe(200)
  })

  // The cookie is never validated here, so keying on it in preference to the
  // address would sell a fresh budget for the price of a random `atoll_sid`
  // and the address ceiling would apply to nobody.
  it('does not let a made-up session cookie escape the address ceiling', async () => {
    const instance = app({ reads: 1 })
    await request(instance, '/v1/events', {
      headers: { cookie: 'atoll_sid=first' },
    })

    const rotated = await request(instance, '/v1/events', {
      headers: { cookie: 'atoll_sid=second' },
    })

    expect(rotated.status).toBe(429)
  })

  // The one case the cookie is the subject: a caller no proxy placed, who
  // would otherwise be skipped entirely.
  it('falls back to the session when nothing reports an address', async () => {
    const instance = app({ reads: 1 })
    const call = (cookie: string) =>
      instance.request('https://api.example/v1/events', {
        headers: { cookie },
      })

    expect((await call(SESSION)).status).toBe(200)
    expect((await call(SESSION)).status).toBe(429)
    expect((await call('atoll_sid=someone-else')).status).toBe(200)
  })

  it('never puts the session cookie itself in a key', async () => {
    const { count, keys } = counting()
    const instance = new Hono<ApiEnv>()
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(rateLimit({ reads: () => 5, writes: () => 5, count }))
    instance.get('/v1/events', (c) => c.text('read'))
    // No address, so the cookie is what the subject is built from.
    await instance.request('https://api.example/v1/events', {
      headers: { cookie: SESSION },
    })

    expect([...keys.keys()].join()).not.toContain('abc')
    expect([...keys.keys()].join()).toContain('s:')
  })

  // Image bytes are proxied through this service, and one feed page is a cache
  // miss per card: sharing the read budget would have a few image-heavy pages
  // spend a viewer's ability to read the feed at all.
  it('spends proxied media from a budget of its own', async () => {
    const instance = new Hono<ApiEnv>()
    instance.onError(errorHandler)
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(
      rateLimit({
        reads: () => 1,
        writes: () => 1,
        media: () => 1,
        count: counting().count,
      }),
    )
    instance.get('/v1/events', (c) => c.text('read'))
    instance.get('/api/v2/media/thing', (c) => c.text('bytes'))

    await request(instance, '/api/v2/media/thing')

    expect((await request(instance, '/api/v2/media/thing')).status).toBe(429)
    expect((await request(instance, '/v1/events')).status).toBe(200)
  })

  // The scheduler, and only it. `requireCronSecret()` runs after this
  // middleware, so exempting the path would have left the one 300-second
  // route uncapped for every caller that fails that check.
  it('exempts the ingest cron for the caller holding its bearer token', async () => {
    const instance = app({ reads: 1, cronSecret: () => 'a-cron-secret' })
    const scheduler = {
      method: 'GET',
      headers: { authorization: 'Bearer a-cron-secret' },
    }

    await request(instance, '/api/cron/replay', scheduler)
    await request(instance, '/api/cron/replay', scheduler)

    expect(
      (await request(instance, '/api/cron/replay', scheduler)).status,
    ).toBe(200)
  })

  it('does not exempt a caller that fails the cron bearer check', async () => {
    const instance = app({ reads: 1, cronSecret: () => 'a-cron-secret' })
    const headers = { authorization: 'Bearer not-the-secret' }

    await request(instance, '/api/cron/replay', { headers })

    expect(
      (await request(instance, '/api/cron/replay', { headers })).status,
    ).toBe(429)
  })

  // Public, uncached, and a Postgres query plus a redis ping per call, so an
  // exemption would leave the cheapest amplifier on the service uncapped. Its
  // own bucket is what keeps a load balancer's poll from being refused for
  // traffic elsewhere.
  it('counts the health probe in a bucket of its own', async () => {
    const instance = app({ reads: 1 })

    expect((await request(instance, '/healthz')).status).toBe(200)
    expect((await request(instance, '/healthz')).status).toBe(429)
    expect((await request(instance, '/v1/events')).status).toBe(200)
  })

  // With no cron secret set, `requireCronSecret()` warns and lets every caller
  // through, so this is the only ceiling left on a 300-second function.
  it('stops exempting the ingest cron when no cron secret gates it', async () => {
    const instance = app({ reads: 1, cronSecret: () => undefined })
    await request(instance, '/api/cron/replay')

    expect((await request(instance, '/api/cron/replay')).status).toBe(429)
  })

  // `CRON_SECRET=` is what `.env.example` ships and what a cleared dashboard
  // field sends. `requireCronSecret()` reads it as unset and opens the route,
  // so this has to read it the same way rather than as "configured".
  it('reads a blank cron secret as no gate at all', async () => {
    const instance = app({ reads: 1, cronSecret: () => '' })
    await request(instance, '/api/cron/replay')

    expect((await request(instance, '/api/cron/replay')).status).toBe(429)
  })

  // The budget belongs to one caller, so a response the CDN holds must not
  // carry it: every hit for the rest of the window would be served that
  // caller's remaining count as its own.
  it('puts no budget headers on a response the CDN will hold', async () => {
    const instance = new Hono<ApiEnv>()
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(
      rateLimit({ reads: () => 5, writes: () => 5, count: counting().count }),
    )
    instance.get('/v1/events', (c) => {
      c.header('cdn-cache-control', 'public, s-maxage=30')
      return c.text('read')
    })

    const response = await request(instance, '/v1/events')

    expect(response.headers.get('cdn-cache-control')).toBe(
      'public, s-maxage=30',
    )
    expect(response.headers.get('ratelimit-limit')).toBeNull()
    expect(response.headers.get('ratelimit-remaining')).toBeNull()
  })

  // The media proxy and the ics/RSS documents write their own policy in plain
  // `Cache-Control` and never set `CDN-Cache-Control`, so a guard that only
  // looked for the latter would pin one caller's budget on an image URL the
  // edge holds for a day.
  it('puts no budget headers on a plain public cache-control either', async () => {
    const instance = new Hono<ApiEnv>()
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(
      rateLimit({ reads: () => 5, writes: () => 5, count: counting().count }),
    )
    instance.get('/api/v2/media/thing', (c) => {
      c.header('cache-control', 'public, max-age=3600, s-maxage=86400')
      return c.text('bytes')
    })

    const response = await request(instance, '/api/v2/media/thing')

    expect(response.headers.get('ratelimit-remaining')).toBeNull()
  })

  it('still reports the budget on a no-store answer', async () => {
    const instance = new Hono<ApiEnv>()
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(
      rateLimit({ reads: () => 5, writes: () => 5, count: counting().count }),
    )
    instance.get('/v1/saved', (c) => {
      c.header('cache-control', 'no-store')
      return c.text('mine')
    })

    const response = await request(instance, '/v1/saved')

    expect(response.headers.get('ratelimit-remaining')).toBe('4')
  })

  // `Cookie: atoll_sid=` is a cookie anyone can send, and every caller sending
  // one would otherwise share the hash of the empty string.
  it('does not treat a blank session cookie as a session', async () => {
    const instance = app({ reads: 1 })
    await request(instance, '/v1/events', { headers: { cookie: 'atoll_sid=' } })

    const other = await instance.request('https://api.example/v1/events', {
      headers: { 'x-real-ip': '198.51.100.9', cookie: 'atoll_sid=' },
    })

    expect(other.status).toBe(200)
  })

  // Our own redis being down must not become an outage of the service: the
  // budget is a ceiling on abuse, not a correctness guarantee.
  it('fails open when the counter cannot answer', async () => {
    const instance = app({ reads: 1, count: async () => null })

    expect((await request(instance, '/v1/events')).status).toBe(200)
    expect((await request(instance, '/v1/events')).status).toBe(200)
  })

  it('publishes no budget headers on a request it could not count', async () => {
    const response = await request(
      app({ reads: 1, count: async () => null }),
      '/v1/events',
    )

    expect(response.headers.get('ratelimit-limit')).toBeNull()
  })

  // Every anonymous render of a deployment whose front end forgot the
  // forwarded-address header arrives from a handful of egress addresses. One
  // bucket for all of them would throttle the whole site, so an
  // unattributable caller is not counted at all.
  it('skips a caller nothing identifies rather than sharing one bucket', async () => {
    const instance = app({ reads: 1 })

    const first = await instance.request('https://api.example/v1/events')
    const second = await instance.request('https://api.example/v1/events')

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
  })

  it('spends nothing when the budget is turned off', async () => {
    const { count, keys } = counting()
    const instance = app({ reads: 0, count })

    expect((await request(instance, '/v1/events')).status).toBe(200)
    expect((await request(instance, '/v1/events')).status).toBe(200)
    expect(keys.size).toBe(0)
  })

  // `publicCache()` refuses CDN headers on any request that read the session,
  // so a limiter that resolved the viewer would silently stop the public reads
  // being cached at the edge.
  it('reads the cookie without resolving the viewer', async () => {
    let resolved = false
    const instance = new Hono<ApiEnv>()
    instance.use(async (c, next) => {
      c.set('viewer', async () => {
        resolved = true
        return null
      })
      await next()
    })
    instance.use(serviceTokenMiddleware(() => undefined))
    instance.use(
      rateLimit({ reads: () => 5, writes: () => 5, count: counting().count }),
    )
    instance.get('/v1/events', (c) => c.text('read'))

    await request(instance, '/v1/events', { headers: { cookie: SESSION } })

    expect(resolved).toBe(false)
  })
})

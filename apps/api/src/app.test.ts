import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { noStore, publicCache } from './cache-policy.ts'
import { PROBLEM_CONTENT_TYPE } from './errors.ts'

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { exports: Record<string, string> }

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('@onandon/events-api', () => {
  it('points its exports map at the module this test loads', () => {
    expect(
      fileURLToPath(new URL(`../${manifest.exports['.']}`, import.meta.url)),
    ).toBe(fileURLToPath(new URL('./app.ts', import.meta.url)))
  })
})

interface DocParam {
  name: string
  in: string
  required?: boolean
  schema?: unknown
}

function queryParams(path: string): Map<string, DocParam> {
  const paths = createApp().getOpenAPI31Document({
    openapi: '3.1.0',
    info: { title: 't', version: '0' },
  }).paths
  const params = (paths?.[path]?.get?.parameters ?? []) as Array<DocParam>
  return new Map(params.filter((p) => p.in === 'query').map((p) => [p.name, p]))
}

describe('createApp', () => {
  it('answers an unknown path with a problem document, not an HTML 404', async () => {
    const response = await createApp().request('/nope')

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({
      status: 404,
      code: 'not_found',
    })
  })

  it('gives every response a request id', async () => {
    const response = await createApp().request('/nope')

    const body = (await response.json()) as { requestId?: string }

    expect(response.headers.get('x-request-id')).toMatch(/^[\w-]{8,}$/)
    expect(body.requestId).toBe(response.headers.get('x-request-id'))
  })

  it('serves the OpenAPI document the routes define themselves', () => {
    const app = createApp()
    app.doc('/openapi.json', {
      openapi: '3.1.0',
      info: { title: 't', version: '0' },
    })

    expect(
      app.getOpenAPI31Document({
        openapi: '3.1.0',
        info: { title: 't', version: '0' },
      }).paths,
    ).toHaveProperty('/healthz')
  })

  // Every route, registered — the document the client generator and the spec
  // endpoint (VEN-1115) will both read. A route that compiles but was never
  // handed to `app` serves 404 and documents nothing.
  //
  // `/api/v2/media/*` is the one absence: a greedy wildcard is not an OpenAPI
  // path template, so it registers outside the document and media.test.ts is
  // what proves it answers.
  it('registers every route it defines', () => {
    const paths = createApp().getOpenAPI31Document({
      openapi: '3.1.0',
      info: { title: 't', version: '0' },
    }).paths

    expect(Object.keys(paths ?? {}).sort()).toEqual([
      '/api/calendar.ics',
      '/api/cron/replay',
      '/api/feed.xml',
      '/healthz',
      '/oauth/callback',
      '/oauth/client-metadata.json',
      '/v1/accounts/{did}/activity',
      '/v1/activity',
      '/v1/auth/login',
      '/v1/auth/logout',
      '/v1/auth/session',
      '/v1/events',
      '/v1/events/facets',
      '/v1/events/{did}/{rkey}',
      '/v1/events/{did}/{rkey}/viewer-state',
      '/v1/feed/for-you',
      '/v1/feed/for-you/earlier',
      '/v1/feed/for-you/filtered',
      '/v1/follows',
      '/v1/geocode',
      '/v1/map/events',
      '/v1/map/events/followed',
      '/v1/onboarding',
      '/v1/onboarding/follow-pack',
      '/v1/onboarding/follow-suggestions',
      '/v1/onboarding/prefs',
      '/v1/onboarding/viewer',
      '/v1/rsvps',
      '/v1/saved',
      '/v1/saves',
      '/v1/venues/{did}',
      '/v1/venues/{did}/claim',
      '/v1/venues/{did}/events',
      '/v1/venues/{did}/label',
      '/v1/venues/{did}/news',
      '/v1/venues/{did}/viewer',
      '/v1/viewer',
      '/v1/viewer/locale',
    ])
  })

  // The query coercions are the contract a client reads: `?lat=52.5` has to
  // document itself as a number, or a generated client sends it as a string.
  it('documents a coerced query param as the type it validates to', () => {
    const params = queryParams('/v1/events')

    expect(params.get('lat')).toMatchObject({
      required: false,
      schema: { type: 'number' },
    })
    expect(params.get('tag')).toMatchObject({
      required: false,
      schema: { type: 'array', items: { type: 'string' } },
    })
  })

  // A param the coercion supplies is one a client never has to: documenting
  // the *resolved* request would publish `q` and `limit` as required and make
  // a generated client demand two values the server defaults.
  it('documents only the params a caller must actually send', () => {
    const params = queryParams('/v1/events/facets')

    expect(params.get('facet')).toMatchObject({ required: true })
    expect(params.get('q')).toMatchObject({ required: false })
    expect(params.get('limit')).toMatchObject({ required: false })
  })

  // The viewer readers are what every later route reads; a request that never
  // asks must not have paid for a session lookup.
  it('leaves the session unread until a handler asks for it', async () => {
    const app = createApp()
    let sessionRead: boolean | undefined
    app.get('/probe', (c) => {
      sessionRead = c.var.sessionRead()
      return c.text('ok')
    })

    await app.request('/probe')

    expect(sessionRead).toBe(false)
  })

  // The limiter runs on every request in this chain, so its headers meet
  // `publicCache()` here and nowhere a middleware test can reach. A budget is
  // one caller's, and a response the CDN holds is served to everyone.
  describe('the rate limiter in the real middleware chain', () => {
    /** A counter with no redis, so the budget is actually enforced here. */
    function spent() {
      const counts = new Map<string, number>()
      return (key: string) => {
        const next = (counts.get(key) ?? 0) + 1
        counts.set(key, next)
        return Promise.resolve(next)
      }
    }

    it('puts no budget headers on a publicly cached read', async () => {
      const app = createApp({
        rateLimit: { reads: () => 100, writes: () => 100, count: spent() },
      })
      app.get('/public-probe', publicCache(), (c) => {
        c.var.cachePublicly()
        return c.text('held')
      })
      app.get('/private-probe', noStore(), (c) => c.text('mine'))
      const headers = { 'x-real-ip': '203.0.113.7' }

      const cached = await app.request('/public-probe', { headers })
      const private_ = await app.request('/private-probe', { headers })

      expect(cached.headers.get('cdn-cache-control')).toContain('s-maxage')
      expect(cached.headers.get('ratelimit-remaining')).toBeNull()
      // The same chain, the same caller: proof the header is withheld for
      // being cacheable rather than never set at all.
      expect(private_.headers.get('ratelimit-remaining')).not.toBeNull()
    })

    it('refuses over the budget without ever reading the session', async () => {
      const app = createApp({
        rateLimit: { reads: () => 1, writes: () => 1, count: spent() },
      })
      let sessionRead: boolean | undefined
      app.get('/probe', (c) => {
        sessionRead = c.var.sessionRead()
        return c.text('ok')
      })
      const headers = { 'x-real-ip': '203.0.113.7', cookie: 'atoll_sid=abc' }

      expect((await app.request('/probe', { headers })).status).toBe(200)
      const refused = await app.request('/probe', { headers })

      expect(refused.status).toBe(429)
      expect(await refused.json()).toMatchObject({ code: 'rate_limited' })
      expect(refused.headers.get('retry-after')).not.toBeNull()
      expect(sessionRead).toBe(false)
    })
  })
})

describe('createApp error mapping', () => {
  it('turns an unexpected throw into a 500 that withholds its message', async () => {
    const app = createApp()
    app.get('/boom', () => {
      throw new Error('connection string postgres://secret@host/db')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await app.request('/boom')
    const body = await response.json()

    expect(response.status).toBe(500)
    expect(body).toMatchObject({ status: 500, code: 'internal_error' })
    expect(JSON.stringify(body)).not.toContain('secret')
  })

  it('never lets an error response be cached', async () => {
    const response = await createApp().request('/nope')

    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('createApp CORS', () => {
  it('echoes an allowed origin with credentials', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://web.example')

    const response = await createApp().request('/healthz', {
      headers: { origin: 'https://web.example' },
    })

    expect(response.headers.get('access-control-allow-origin')).toBe(
      'https://web.example',
    )
    expect(response.headers.get('access-control-allow-credentials')).toBe(
      'true',
    )
  })

  it('tells an unlisted origin nothing, rather than a wildcard', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://web.example')

    const response = await createApp().request('/healthz', {
      headers: { origin: 'https://evil.example' },
    })

    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })
})

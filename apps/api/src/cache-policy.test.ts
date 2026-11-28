import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { PUBLIC_CACHE_HEADERS } from '@onandon/events-core/http/public-cache'
import {
  PublicCacheViolation,
  cachePolicy,
  publicCache,
} from './cache-policy.ts'
import { sessionMiddleware } from './middleware/session.ts'
import type { SessionReaders } from './middleware/session.ts'
import type { ApiEnv } from './types.ts'

const readers: SessionReaders = {
  readSession: async () => ({ value: null }),
  readAppSessionUser: async () => null,
}

// The violation is a throw, and hono turns a throw into a response, so the
// assertion has to reach the error itself rather than the status it became.
function appWithCapture(withSession = true) {
  const instance = new Hono<ApiEnv>()
  instance.use(cachePolicy)
  if (withSession) instance.use(sessionMiddleware(readers))
  const thrown: Array<unknown> = []
  instance.onError((error, c) => {
    thrown.push(error)
    return c.text('error', 500)
  })
  return { instance, thrown }
}

describe('publicCache', () => {
  it('puts the CDN policy on a public read', async () => {
    const { instance } = appWithCapture()
    instance.get('/events', publicCache(), (c) => {
      c.var.cachePublicly()
      return c.json({ events: [] })
    })

    const response = await instance.request('/events')

    expect(response.headers.get('cdn-cache-control')).toBe(
      PUBLIC_CACHE_HEADERS['cdn-cache-control'],
    )
    expect(response.headers.get('cache-control')).toBe(
      PUBLIC_CACHE_HEADERS['cache-control'],
    )
  })

  // What replaces the `/_serverFn/` prefix check: the invariant it protected,
  // asserted directly. A viewer-varying answer at the CDN is one viewer's
  // saved events served to another.
  it('is an error to put on a route that read the session', async () => {
    const { instance, thrown } = appWithCapture()
    instance.get('/for-you', publicCache(), async (c) => {
      await c.var.viewer()
      return c.json({ events: [] })
    })

    const response = await instance.request('/for-you')

    expect(thrown[0]).toBeInstanceOf(PublicCacheViolation)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })

  it('names the route that broke the rule', async () => {
    const { instance, thrown } = appWithCapture()
    instance.get('/for-you', publicCache(), async (c) => {
      await c.var.viewerUser()
      return c.json({})
    })

    await instance.request('/for-you')

    expect((thrown[0] as Error).message).toContain('GET /for-you')
  })

  it('is an error to put on a response that sets a cookie', async () => {
    const { instance, thrown } = appWithCapture()
    instance.get('/events', publicCache(), (c) => {
      c.var.cachePublicly()
      c.header('set-cookie', 'atoll_sid=abc')
      return c.json({ events: [] })
    })

    const response = await instance.request('/events')

    expect(thrown[0]).toBeInstanceOf(PublicCacheViolation)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })

  it('refuses to vouch for a request no session middleware ran on', async () => {
    const { instance, thrown } = appWithCapture(false)
    instance.get('/events', publicCache(), (c) => {
      c.var.cachePublicly()
      return c.json({ events: [] })
    })

    await instance.request('/events')

    expect(thrown[0]).toBeInstanceOf(PublicCacheViolation)
  })

  // Pinning a 404 or a 500 at the edge holds the error for the whole window.
  it('leaves a non-2xx uncached', async () => {
    const { instance } = appWithCapture()
    instance.get('/missing', publicCache(), (c) => {
      c.var.cachePublicly()
      return c.json({ error: 'gone' }, 404)
    })

    const response = await instance.request('/missing')

    expect(response.status).toBe(404)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })

  // The conditional half of `cachePublicly()`: an empty feed may be a store
  // ingestion is seconds from filling, and pinning "0 events" at the edge
  // outlives that by the whole window.
  it('leaves an answer the handler did not vouch for uncached', async () => {
    const { instance } = appWithCapture()
    instance.get('/events', publicCache(), (c) => c.json({ events: [] }))

    const response = await instance.request('/events')

    expect(response.status).toBe(200)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })

  // Otherwise the symptom of a forgotten `publicCache()` is a route that
  // believes it is cached and silently never reaches the edge.
  it('is an error to vouch for an answer on a route with no policy', async () => {
    const { instance, thrown } = appWithCapture()
    instance.get('/events', (c) => {
      c.var.cachePublicly()
      return c.json({ events: [] })
    })

    await instance.request('/events')

    expect(thrown[0]).toBeInstanceOf(PublicCacheViolation)
    expect((thrown[0] as Error).message).toContain('GET /events')
  })

  it('leaves a mutation uncached even when nothing read the session', async () => {
    const { instance } = appWithCapture()
    instance.post('/thing', publicCache(), (c) => {
      c.var.cachePublicly()
      return c.json({ ok: true })
    })

    const response = await instance.request('/thing', { method: 'POST' })

    expect(response.status).toBe(200)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })
})

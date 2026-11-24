import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'

// The proxy's own behaviour — upstream headers, timeouts, what it forwards and
// what it refuses — is asserted in @onandon-events/core/media/proxy. What this covers is
// the wiring: that the greedy path reaches it intact, under both methods, and
// that nothing in the middleware chain rewrites the bytes on the way out.

function proxySpy(response = new Response('bytes')) {
  return vi.fn(async (request: Request) => {
    void request
    return response.clone()
  })
}

describe('/api/v2/media/*', () => {
  it('hands the request to the proxy with its path intact', async () => {
    const media = proxySpy()

    await createApp({ media }).request('/api/v2/media/site/cover.jpg')

    expect(media).toHaveBeenCalledTimes(1)
    expect(new URL(media.mock.calls[0][0].url).pathname).toBe(
      '/api/v2/media/site/cover.jpg',
    )
  })

  it('serves a deep path, which is the shape upstream actually publishes', async () => {
    const media = proxySpy()

    await createApp({ media }).request('/api/v2/media/a/b/c/d/cover@2x.webp?')

    expect(new URL(media.mock.calls[0][0].url).pathname).toBe(
      '/api/v2/media/a/b/c/d/cover@2x.webp',
    )
  })

  it('answers HEAD, which is what a cache revalidates with', async () => {
    const media = proxySpy()

    const response = await createApp({ media }).request(
      '/api/v2/media/site/cover.jpg',
      { method: 'HEAD' },
    )

    expect(response.status).toBe(200)
    expect(media.mock.calls[0][0].method).toBe('HEAD')
  })

  it("serves the upstream's answer rather than one of its own", async () => {
    const media = proxySpy(
      new Response('bytes', {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      }),
    )

    const response = await createApp({ media }).request(
      '/api/v2/media/site/cover.jpg',
    )

    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(await response.text()).toBe('bytes')
  })

  it('passes an upstream failure through as it came', async () => {
    const media = proxySpy(new Response('gone', { status: 404 }))

    const response = await createApp({ media }).request(
      '/api/v2/media/site/missing.jpg',
    )

    expect(response.status).toBe(404)
  })

  // Through the real proxy, because what refuses this is its path rule rather
  // than the router: Hono's trailing wildcard matches the bare prefix too.
  it('refuses a request that names no image', async () => {
    const response = await createApp().request('/api/v2/media')

    expect(response.status).toBe(400)
  })

  it('refuses a cache-busting query, which the rewrite never emits', async () => {
    const response = await createApp().request(
      '/api/v2/media/site/cover.jpg?v=2',
    )

    expect(response.status).toBe(400)
  })

  it('is a read: a POST to it is not a route', async () => {
    const media = proxySpy()

    const response = await createApp({ media }).request(
      '/api/v2/media/site/cover.jpg',
      { method: 'POST' },
    )

    expect(response.status).toBe(404)
    expect(media).not.toHaveBeenCalled()
  })
})

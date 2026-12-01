import { handleMediaProxy } from '@onandon/events-core/media/proxy'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { REQUEST_ID_HEADER } from '../middleware/request-id.ts'

// The proxy's behaviour is tested in core; this covers the wiring.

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

  // The real proxy, since its own cache policy is what has to reach the middleware.
  it('keeps the per-request id off an answer the edge holds for a year', async () => {
    const upstream = vi.fn().mockResolvedValue(
      new Response('bytes', {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    )
    const media: typeof handleMediaProxy = (request) =>
      handleMediaProxy(request, upstream)

    const response = await createApp({ media }).request(
      '/api/v2/media/cdn/site/cmw0itdj40001l307ks4vb7p8',
    )

    expect(response.headers.get('cdn-cache-control')).toContain(
      'max-age=31536000',
    )
    expect(response.headers.get(REQUEST_ID_HEADER)).toBeNull()
  })

  it('passes an upstream failure through as it came', async () => {
    const media = proxySpy(new Response('gone', { status: 404 }))

    const response = await createApp({ media }).request(
      '/api/v2/media/site/missing.jpg',
    )

    expect(response.status).toBe(404)
  })

  // Hono's trailing wildcard matches the bare prefix too, so the proxy's path rule is what refuses this.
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

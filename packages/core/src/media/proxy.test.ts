import { describe, expect, it, vi } from 'vitest'
import { handleMediaProxy } from './proxy.ts'

const PATH = '/api/v2/media/cdn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8'
const UPSTREAM = `https://app.venuecms.com${PATH}`

function request(path = PATH, init?: RequestInit): Request {
  return new Request(`https://events.example${path}`, init)
}

const UPSTREAM_HEADERS: Record<string, string> = {
  'content-type': 'image/jpeg',
  etag: '"abc"',
  'last-modified': 'Tue, 03 Nov 2026 10:04:09 GMT',
  'accept-ranges': 'bytes',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'set-cookie': 'session=secret',
  'cache-control': 'public, max-age=60',
}

function imageResponse(
  body = 'jpegbytes',
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { ...UPSTREAM_HEADERS, ...init.headers },
  })
}

describe('handleMediaProxy', () => {
  it('serves the upstream image from this origin', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(imageResponse())
    const res = await handleMediaProxy(request(), fetchImpl)

    expect(fetchImpl.mock.calls[0][0]).toBe(UPSTREAM)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('etag')).toBe('"abc"')
    expect(res.headers.get('last-modified')).toBe(
      'Tue, 03 Nov 2026 10:04:09 GMT',
    )
    expect(res.headers.get('accept-ranges')).toBeNull()
    expect(await res.text()).toBe('jpegbytes')
  })

  it('drops the headers that made the image unpaintable here', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(imageResponse()),
    )
    expect(res.headers.get('cross-origin-resource-policy')).toBeNull()
    expect(res.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('caches a per-upload id for a year and immutably, in both caches', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(imageResponse()),
    )
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(res.headers.get('cdn-cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
  })

  // Neither cache here can be purged, so a republishable name keeps a window.
  it('leaves a path upstream can republish on the shorter policy', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(imageResponse())
    for (const path of [
      '/api/v2/media/sites/x/media/poster.png',
      '/api/v2/media/cdn/s1/a.jpg',
      '/api/v2/media/cdn/s1/logo',
      '/api/v2/media/cdn/s1/summerposterfinal',
      '/api/v2/media/cdn/s1/coverposterfinalversion',
      '/api/v2/media/cdn/site/a/b',
      '/api/v2/media/cdn/site/cmw0itdj40001l307ks4vb7p8/thumb.jpg',
      '/api/v2/media/cdn/abc',
      '/api/v2/media/cdnx/site/cmw0itdj40001l307ks4vb7p8',
    ]) {
      const res = await handleMediaProxy(request(path), fetchImpl)
      expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
      expect(res.headers.get('cdn-cache-control')).toBe(
        'public, s-maxage=86400, stale-while-revalidate=604800',
      )
    }
  })

  it('judges the path it fetched, so one object gets one policy', async () => {
    const res = await handleMediaProxy(
      request('/api/v2/media/%63dn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8'),
      vi.fn().mockResolvedValue(imageResponse()),
    )
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
  })

  it('forwards revalidation headers and nothing else', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(imageResponse())
    await handleMediaProxy(
      request(PATH, {
        headers: {
          'if-none-match': '"abc"',
          'if-modified-since': 'Tue, 03 Nov 2026 10:04:09 GMT',
          cookie: 'session=secret',
          authorization: 'Bearer t',
          accept: 'image/avif,image/webp,*/*',
          range: 'bytes=0-1023',
        },
      }),
      fetchImpl,
    )
    const sent = new Headers(
      (fetchImpl.mock.calls[0][1] as RequestInit).headers,
    )
    expect(sent.get('if-none-match')).toBe('"abc"')
    expect(sent.get('if-modified-since')).toBe('Tue, 03 Nov 2026 10:04:09 GMT')
    expect(sent.get('cookie')).toBeNull()
    expect(sent.get('authorization')).toBeNull()
    expect(sent.get('accept')).toBeNull()
    expect(sent.get('range')).toBeNull()
  })

  it('never answers with a partial body under the shared cache key', async () => {
    const res = await handleMediaProxy(
      request(PATH, { headers: { range: 'bytes=0-3' } }),
      vi.fn().mockResolvedValue(
        imageResponse('jpeg', {
          status: 206,
          headers: { 'content-range': 'bytes 0-3/9' },
        }),
      ),
    )
    expect(res.status).toBe(502)
    expect(res.headers.get('content-range')).toBeNull()
  })

  it('passes a 304 back without a body', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 304, headers: { etag: '"abc"' } }),
      )
    const res = await handleMediaProxy(
      request(PATH, { headers: { 'if-none-match': '"abc"' } }),
      fetchImpl,
    )
    expect(res.status).toBe(304)
    expect(res.headers.get('etag')).toBe('"abc"')
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(await res.text()).toBe('')
  })

  it('answers HEAD without reading the body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(imageResponse())
    const res = await handleMediaProxy(
      request(PATH, { method: 'HEAD' }),
      fetchImpl,
    )
    expect((fetchImpl.mock.calls[0][1] as RequestInit).method).toBe('HEAD')
    expect(res.status).toBe(200)
    expect(res.body).toBeNull()
  })

  it('does not describe a decoded body with the encoded length', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(
        imageResponse('decoded-bytes-are-longer-than-the-encoded-length', {
          headers: { 'content-encoding': 'gzip', 'content-length': '12' },
        }),
      ),
    )
    expect(res.headers.get('content-length')).toBeNull()
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(await res.text()).toBe(
      'decoded-bytes-are-longer-than-the-encoded-length',
    )
  })

  it('refuses a query instead of minting another cache key for it', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(imageResponse())
    const res = await handleMediaProxy(request(`${PATH}?n=93417`), fetchImpl)
    expect(res.status).toBe(400)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('will not re-serve an SVG, which would script on this origin', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
          {
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
          },
        ),
      ),
    )
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain('svg')
  })

  it('reads the content type case- and parameter-insensitively', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(
        imageResponse('jpegbytes', {
          headers: { 'content-type': 'Image/JPEG; charset=binary' },
        }),
      ),
    )
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('jpegbytes')
  })

  it('tells the browser not to sniff the bytes it serves', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(imageResponse()),
    )
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('stops timing the exchange once the headers are in', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      const signal = init?.signal
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              setTimeout(() => {
                if (signal?.aborted) {
                  controller.error(new Error('aborted mid-stream'))
                  return
                }
                controller.enqueue(new TextEncoder().encode('jpegbytes'))
                controller.close()
              }, 120)
            },
          }),
          { status: 200, headers: UPSTREAM_HEADERS },
        ),
      )
    })
    const res = await handleMediaProxy(request(), fetchImpl, 30)
    expect(res.status).toBe(200)
    await expect(res.text()).resolves.toBe('jpegbytes')
  })

  it('still gives up when the headers themselves never arrive', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          })
        }),
    )
    const res = await handleMediaProxy(request(), fetchImpl, 30)
    expect(res.status).toBe(504)
  })

  it('releases an upstream body it does not forward', async () => {
    for (const upstream of [
      new Response('nope', { status: 500 }),
      new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
      new Response('{}', {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    ]) {
      await handleMediaProxy(request(), vi.fn().mockResolvedValue(upstream))
      expect(upstream.bodyUsed || upstream.body?.locked).toBeTruthy()
    }
  })

  it('rejects a path it will not fetch before touching the network', async () => {
    const fetchImpl = vi.fn()
    for (const path of [
      '/api/v2/media/',
      '/api/v2/media/cdn//a',
      '/api/v2/media/cdn/a%2F..%2Fb',
      '/api/v2/media/cdn/%2e%2e',
    ]) {
      const res = await handleMediaProxy(request(path), fetchImpl)
      expect(res.status).toBe(400)
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('will not serve a non-image, so it is no use as an open proxy', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(
        new Response('{"secret":1}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain('secret')
  })

  it('passes a missing image through as missing, briefly cached', async () => {
    const res = await handleMediaProxy(
      request(),
      vi.fn().mockResolvedValue(
        new Response('{"error":"not found"}', {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )
    expect(res.status).toBe(404)
    // An image that shows up later must not be a year of 404s.
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    expect(res.headers.get('cdn-cache-control')).toBe('public, max-age=300')
  })

  it('reports an upstream failure as a bad gateway, uncached', async () => {
    for (const upstream of [
      () => Promise.resolve(new Response('nope', { status: 500 })),
      () => Promise.reject(new Error('socket hang up')),
    ]) {
      const res = await handleMediaProxy(request(), vi.fn(upstream))
      expect(res.status).toBe(502)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
  })

  it('gives up on a hung upstream rather than holding the request open', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      return Promise.reject(
        Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
      )
    })
    const res = await handleMediaProxy(request(), fetchImpl)
    expect(res.status).toBe(504)
  })
})

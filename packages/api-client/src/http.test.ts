import { describe, expect, it, vi } from 'vitest'
import { ApiError } from './error.ts'
import { createTransport, queryString } from './http.ts'
import type { FetchLike } from './http.ts'

// The transport's own contract: how a request is addressed and spelled, and
// what a refusal becomes. The typed surface on top of it is ./client.test.ts.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function problemResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  })
}

type FetchArgs = Parameters<FetchLike>

function stub(response: Response | (() => Response)) {
  return vi.fn(async (_input: FetchArgs[0], _init?: FetchArgs[1]) =>
    typeof response === 'function' ? response() : response,
  )
}

/** The call a stub recorded: what any assertion about the wire reads. */
function call(fetch: ReturnType<typeof stub>, index = 0) {
  const [url, init] = fetch.mock.calls[index]
  return { url: String(url), init: init ?? {} }
}

describe('queryString', () => {
  it('is empty for nothing to send', () => {
    expect(queryString(undefined)).toBe('')
    expect(queryString({})).toBe('')
  })

  // The strings "undefined" and "null" would be read as filters the viewer
  // never set by every input schema in @onandon/events-contracts.
  it('drops absent values rather than spelling them out', () => {
    expect(queryString({ q: undefined, city: null, lat: 0 })).toBe('?lat=0')
  })

  it('repeats a key for a multi-select, which is how the API reads one', () => {
    expect(queryString({ tag: ['noise', 'jazz'] })).toBe('?tag=noise&tag=jazz')
  })

  it('keeps a false and an empty string, which are answers', () => {
    expect(queryString({ exact: false, q: '' })).toBe('?exact=false&q=')
  })

  it('encodes what a URL cannot carry raw', () => {
    expect(queryString({ cursor: 'v1|1|at://x' })).toBe(
      '?cursor=v1%7C1%7Cat%3A%2F%2Fx',
    )
  })
})

describe('a GET', () => {
  it('addresses the configured origin', async () => {
    const fetch = stub(jsonResponse({ ok: true }))
    const http = createTransport({ baseUrl: 'https://api.test', fetch })

    await http.get('/v1/events', { q: 'drone' })

    expect(call(fetch).url).toBe('https://api.test/v1/events?q=drone')
  })

  // `''` is the same-origin deployment, where the API is proxied under the
  // front end's own hostname.
  it('sends a same-origin path when there is no base', async () => {
    const fetch = stub(jsonResponse([]))
    const http = createTransport({ baseUrl: '', fetch })

    await http.get('/v1/events/facets')

    expect(call(fetch).url).toBe('/v1/events/facets')
  })

  it('does not double the slash on a base that ends in one', async () => {
    const fetch = stub(jsonResponse(null))
    const http = createTransport({ baseUrl: 'https://api.test/', fetch })

    await http.get('/v1/viewer')

    expect(call(fetch).url).toBe('https://api.test/v1/viewer')
  })

  it('returns the parsed body', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(jsonResponse({ label: 'Fylkingen' })),
    })

    await expect(http.get('/v1/venues/did:plc:x/label')).resolves.toEqual({
      label: 'Fylkingen',
    })
  })
})

describe('credentials and headers', () => {
  // Without it the session cookie never leaves the browser cross-origin, and
  // every viewer-scoped read answers signed out.
  it('sends the configured credentials mode', async () => {
    const fetch = stub(jsonResponse(null))
    const http = createTransport({
      baseUrl: 'https://api.test',
      credentials: 'include',
      fetch,
    })

    await http.get('/v1/viewer')

    expect(call(fetch).init.credentials).toBe('include')
  })

  it('omits the mode when none is configured, as SSR wants', async () => {
    const fetch = stub(jsonResponse(null))
    const http = createTransport({ baseUrl: 'https://api.test', fetch })

    await http.get('/v1/viewer')

    expect(call(fetch).init.credentials).toBeUndefined()
  })

  // Read per call, not closed over: an SSR client forwards the headers of the
  // request it is rendering, and those differ per viewer.
  it('reads the header thunk on every request', async () => {
    // A fresh response per call: a `Response` body can only be read once, and
    // the second read of one object comes back empty.
    const fetch = stub(() => jsonResponse(null))
    const cookies = ['atoll_sid=first', 'atoll_sid=second']
    const http = createTransport({
      baseUrl: '',
      fetch,
      headers: () => ({ cookie: cookies.shift() ?? '' }),
    })

    await http.get('/v1/viewer')
    await http.get('/v1/viewer')

    expect(new Headers(call(fetch, 0).init.headers).get('cookie')).toBe(
      'atoll_sid=first',
    )
    expect(new Headers(call(fetch, 1).init.headers).get('cookie')).toBe(
      'atoll_sid=second',
    )
  })

  it('declares JSON on a body and asks for it on every read', async () => {
    const fetch = stub(jsonResponse({ saved: true }))
    const http = createTransport({ baseUrl: '', fetch })

    await http.post('/v1/saves', { did: 'did:plc:v', rkey: 'r', saved: true })

    const headers = new Headers(call(fetch).init.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('accept')).toBe('application/json')
    expect(call(fetch).init.body).toBe(
      '{"did":"did:plc:v","rkey":"r","saved":true}',
    )
  })

  it('sends no content-type on a bodiless write', async () => {
    const fetch = stub(new Response(null, { status: 204 }))
    const http = createTransport({ baseUrl: '', fetch })

    await http.send('POST', '/v1/auth/logout')

    expect(new Headers(call(fetch).init.headers).get('content-type')).toBeNull()
  })

  // The hook SSR hangs the session teardown cookie on: the API clears
  // `atoll_sid` when it finds the grant gone, and the document being rendered
  // is the only response that can carry it to the browser.
  it('hands every response to the observer before reading its body', async () => {
    const seen: Array<string | null> = []
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        () =>
          new Response(JSON.stringify(null), {
            headers: {
              'content-type': 'application/json',
              'set-cookie': 'atoll_sid=; Max-Age=0',
            },
          }),
      ),
      onResponse: (response) => seen.push(response.headers.get('set-cookie')),
    })

    await http.get('/v1/viewer')

    expect(seen).toEqual(['atoll_sid=; Max-Age=0'])
  })

  it('threads an abort signal through, so a cancelled read stops', async () => {
    const fetch = stub(jsonResponse(null))
    const http = createTransport({ baseUrl: '', fetch })
    const controller = new AbortController()

    await http.get('/v1/activity', undefined, { signal: controller.signal })

    expect(call(fetch).init.signal).toBe(controller.signal)
  })
})

describe('a refusal', () => {
  it('becomes an ApiError carrying what the problem said', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        problemResponse(
          {
            type: 'about:blank',
            title: 'Unauthorized',
            status: 401,
            code: 'unauthorized',
            detail: 'Sign in to save events',
            requestId: 'req-1',
          },
          401,
        ),
      ),
    })

    const error = await http
      .post('/v1/saves', {})
      .catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 401,
      code: 'unauthorized',
      // The sentence the viewer reads, not the generic title.
      message: 'Sign in to save events',
      requestId: 'req-1',
    })
  })

  it('carries the field issues a validation failure names', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        problemResponse(
          {
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            code: 'validation_failed',
            detail: 'The request did not match the schema for this route.',
            issues: [{ path: 'did', message: 'an event DID is required' }],
          },
          400,
        ),
      ),
    })

    const error = await http.get('/v1/events/x/y').catch((e: unknown) => e)

    expect(ApiError.prototype.isPrototypeOf(error as object)).toBe(true)
    expect((error as ApiError).issues).toEqual([
      { path: 'did', message: 'an event DID is required' },
    ])
  })

  // A proxy's HTML error page, or an empty 502 from a platform that never
  // reached the service: the status is the whole answer, and it must still be
  // one `catch` away.
  it('becomes the bare status when the body is not a problem', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(new Response('<html>502</html>', { status: 502 })),
    })

    await expect(http.get('/v1/events')).rejects.toMatchObject({
      status: 502,
      code: 'http_error',
    })
  })

  it('reports the status even when the problem body is unparseable', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        new Response('{ not json', {
          status: 500,
          headers: { 'content-type': 'application/problem+json' },
        }),
      ),
    })

    await expect(http.get('/v1/events')).rejects.toMatchObject({ status: 500 })
  })

  // A transport failure is not a refusal: nothing answered, so there is no
  // status to report and the caller's own retry or degrade applies.
  it('lets a failed fetch through as itself', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: vi.fn(() => Promise.reject(new TypeError('network down'))),
    })

    await expect(http.get('/v1/events')).rejects.toThrow('network down')
  })
})

describe('an answer with no body', () => {
  it('resolves a 204 rather than failing to parse nothing', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(new Response(null, { status: 204 })),
    })

    await expect(
      http.send('DELETE', '/v1/events/did:plc:x/r'),
    ).resolves.toBeUndefined()
  })

  // A missing rewrite in front of the service, which answers the front end's
  // own document with a 200. Resolving that as `undefined` would hand a
  // component a payload-shaped nothing and crash it in render.
  it('refuses a 200 that carried no JSON', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        new Response('<!doctype html><title>onandon</title>', {
          headers: { 'content-type': 'text/html' },
        }),
      ),
    })

    await expect(http.get('/v1/events')).rejects.toMatchObject({
      status: 200,
      code: 'unexpected_response',
    })
  })

  // The same thing on a mutation, where it is worse: a 200 of HTML carries no
  // body either, so counting "no body" as the answer would report a delete or
  // a sign-out that never reached the service. Every mutation on this surface
  // answers 204, so nothing else is one.
  it('refuses a mutation answered by anything but a 204', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        new Response('<!doctype html><title>onandon</title>', {
          headers: { 'content-type': 'text/html' },
        }),
      ),
    })

    await expect(
      http.send('DELETE', '/v1/events/did:plc:x/r'),
    ).rejects.toMatchObject({ status: 200, code: 'unexpected_response' })
  })

  it('refuses a 200 whose JSON did not parse', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(
        new Response('{ not json', {
          headers: { 'content-type': 'application/json' },
        }),
      ),
    })

    await expect(http.get('/v1/events')).rejects.toMatchObject({
      code: 'unexpected_response',
    })
  })

  // `null` is a body: /v1/viewer answers it for a signed-out viewer, and the
  // header reads it as "nobody is signed in".
  it('keeps a null payload, which is an answer', async () => {
    const http = createTransport({
      baseUrl: '',
      fetch: stub(jsonResponse(null)),
    })

    await expect(http.get('/v1/viewer')).resolves.toBeNull()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The render's own client. Everything it does is invisible in a page that
// looks right: a cookie not forwarded renders the document signed out, a
// `Set-Cookie` not relayed leaves a dead session in the browser for the
// cookie's whole month (VEN-856), and a base URL derived from the request
// would have this app answer its own call.

let request = new Request('https://events.example/')
let responseHeaders = new Headers()

vi.mock('@tanstack/react-start/server-only', () => ({}))
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => request,
  getResponseHeaders: () => responseHeaders,
}))

const created: Array<{
  baseUrl: string
  headers?: () => Record<string, string>
  onResponse?: (response: Response) => void
}> = []

vi.mock('@onandon/events-api-client', () => ({
  createApiClient: (options: {
    baseUrl: string
    headers?: () => Record<string, string>
    onResponse?: (response: Response) => void
  }) => {
    created.push(options)
    return { options }
  },
}))

const { ssrApiClient } = await import('#/lib/api/ssr')

beforeEach(() => {
  process.env.API_BASE_URL = 'http://127.0.0.1:3001'
  request = new Request('https://events.example/')
  responseHeaders = new Headers()
  created.length = 0
})

afterEach(() => {
  delete process.env.API_BASE_URL
})

/** The options the client was built with, for the current request. */
function client() {
  ssrApiClient()
  return created[created.length - 1]
}

describe('the SSR client', () => {
  it('reads the API where this render is configured to, not where it is served', () => {
    expect(client().baseUrl).toBe('http://127.0.0.1:3001')
  })

  // No fallback, and the comment in the module says why: deriving it from the
  // request has this app answer its own call, or lose the cookie over the
  // redirect to https. A render with nothing configured has to fail loudly.
  it('refuses to guess when nothing configures a base', () => {
    delete process.env.API_BASE_URL

    expect(() => ssrApiClient()).toThrow(/API_BASE_URL/)
  })

  it('forwards who is asking and what language they asked in', () => {
    request = new Request('https://events.example/', {
      headers: {
        cookie: 'atoll_sid=abc',
        'accept-language': 'sv-SE,sv;q=0.9',
        'user-agent': 'a reader',
      },
    })

    const headers = client().headers?.() ?? {}

    expect(headers.cookie).toBe('atoll_sid=abc')
    expect(headers['accept-language']).toBe('sv-SE,sv;q=0.9')
    // Nothing else travels: a third party gets no headers it has no use for.
    expect(Object.keys(headers).sort()).toEqual(['accept-language', 'cookie'])
  })

  // Every render of this deployment leaves from the same few egress addresses,
  // so the API cannot tell one viewer's renders from another's by address
  // alone. The token is what makes it believe the address beside it, and it
  // authorizes nothing.
  describe('how it identifies itself to the API', () => {
    afterEach(() => {
      delete process.env.SERVICE_TOKEN
    })

    it('sends the token and the viewer’s address when one is configured', () => {
      process.env.SERVICE_TOKEN = 'a-service-token'
      request = new Request('https://events.example/', {
        headers: { 'x-real-ip': '203.0.113.7' },
      })

      const headers = client().headers?.() ?? {}

      expect(headers['x-service-token']).toBe('a-service-token')
      expect(headers['x-client-address']).toBe('203.0.113.7')
    })

    it('sends neither when no token is configured', () => {
      request = new Request('https://events.example/', {
        headers: { 'x-real-ip': '203.0.113.7' },
      })

      expect(Object.keys(client().headers?.() ?? {})).toEqual([])
    })

    // An address the render cannot determine is left out rather than sent
    // empty; the API then falls back to the address it sees for itself.
    it('sends the token alone when nothing reports an address', () => {
      process.env.SERVICE_TOKEN = 'a-service-token'

      const headers = client().headers?.() ?? {}

      expect(headers['x-service-token']).toBe('a-service-token')
      expect(headers['x-client-address']).toBeUndefined()
    })

    // The proxy chain appends, so the first entry is the viewer and the rest
    // are hops; forwarding the whole header would have the API key a budget on
    // our own infrastructure's address.
    it('forwards the viewer out of a proxy chain, not the whole header', () => {
      process.env.SERVICE_TOKEN = 'a-service-token'
      request = new Request('https://events.example/', {
        headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' },
      })

      expect((client().headers?.() ?? {})['x-client-address']).toBe(
        '203.0.113.7',
      )
    })
  })

  it('is one client per document, so the environment is read once', () => {
    const first = ssrApiClient()
    const second = ssrApiClient()

    expect(second).toBe(first)
    expect(created).toHaveLength(1)
  })

  it('builds a new one for the next document', () => {
    ssrApiClient()
    request = new Request('https://events.example/other')
    ssrApiClient()

    expect(created).toHaveLength(2)
  })

  describe('the session teardown it carries to the browser', () => {
    const teardown = 'atoll_sid=; Max-Age=0; Path=/'

    it('puts the API’s Set-Cookie onto the document', () => {
      client().onResponse?.(
        new Response(null, { headers: { 'set-cookie': teardown } }),
      )

      expect(responseHeaders.getSetCookie()).toEqual([teardown])
    })

    it('keeps a cookie the document already had', () => {
      responseHeaders.append('set-cookie', 'venue-feed-view=agenda; Path=/')

      client().onResponse?.(
        new Response(null, { headers: { 'set-cookie': teardown } }),
      )

      expect(responseHeaders.getSetCookie()).toEqual([
        'venue-feed-view=agenda; Path=/',
        teardown,
      ])
    })

    // A document makes several calls and every one of them finds the same
    // grant gone, so the same teardown arrives repeatedly.
    it('does not repeat one it already carried', () => {
      const relay = client().onResponse
      const answer = () =>
        relay?.(new Response(null, { headers: { 'set-cookie': teardown } }))

      answer()
      answer()

      expect(responseHeaders.getSetCookie()).toEqual([teardown])
    })

    it('leaves the document alone when the API sets nothing', () => {
      client().onResponse?.(new Response(null))

      expect(responseHeaders.getSetCookie()).toEqual([])
    })
  })
})

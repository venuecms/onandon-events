import { mediaUpstreamHref } from './url.ts'

// Re-serves venuecms images from this origin so the browser applies no
// cross-origin policy to them.

// Bounds only the wait for response headers: a whole-exchange timeout would
// abort large covers mid-stream.
const UPSTREAM_HEADERS_TIMEOUT_MS = 10_000

// Never a credential: this fetch runs on behalf of every viewer. `accept` and
// `range` are dropped too, so the body cannot vary under the path-only cache key.
const FORWARDED_REQUEST_HEADERS = ['if-none-match', 'if-modified-since']

// `content-length` is absent: fetch decodes a gzip/br body but keeps the
// encoded length, and the client truncates on the mismatch.
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'etag', 'last-modified']

// An allowlist, not an `image/` prefix: an SVG served from this origin runs
// script where the session cookie lives.
const SERVED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
])

function servedImageType(response: Response): string | undefined {
  const type = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase()
  return type && SERVED_IMAGE_TYPES.has(type) ? type : undefined
}

// A media id is minted per upload, so a replaced image arrives under a new
// path and there is nothing to revalidate for. The CDN policy is spelled out
// separately so the per-request id stays off a response held for a year.
const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const MEDIA_CACHE_HEADERS = {
  'cache-control': MEDIA_CACHE_CONTROL,
  'cdn-cache-control': MEDIA_CACHE_CONTROL,
}

// Cached briefly so one broken record cannot flood upstream.
const MISSING_CACHE_CONTROL = 'public, max-age=60, s-maxage=300'

function errorResponse(status: number, error: string): Response {
  return Response.json(
    { error },
    { status, headers: { 'cache-control': 'no-store' } },
  )
}

// An unconsumed body holds its pooled connection until GC.
function discard(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

export async function handleMediaProxy(
  request: Request,
  fetchImpl: typeof fetch = fetch,
  headersTimeoutMs: number = UPSTREAM_HEADERS_TIMEOUT_MS,
): Promise<Response> {
  const url = new URL(request.url)
  const upstream = mediaUpstreamHref(url.pathname)
  if (!upstream) return errorResponse(400, 'invalid media path')
  // The path alone names the image; accepting a query would mint unbounded
  // CDN keys, each a fresh upstream fetch.
  if (url.search) return errorResponse(400, 'unexpected query')

  const headers = new Headers()
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  const method = request.method === 'HEAD' ? 'HEAD' : 'GET'
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), headersTimeoutMs)
  let response: Response
  try {
    response = await fetchImpl(upstream, {
      method,
      headers,
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch (err) {
    const timedOut =
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError')
    return timedOut
      ? errorResponse(504, 'media upstream timed out')
      : errorResponse(502, 'media upstream unreachable')
  } finally {
    // Left armed, the deadline would abort the body as it streams.
    clearTimeout(deadline)
  }

  if (response.status === 404) {
    discard(response)
    return Response.json(
      { error: 'not found' },
      { status: 404, headers: { 'cache-control': MISSING_CACHE_CONTROL } },
    )
  }

  const out = new Headers(MEDIA_CACHE_HEADERS)

  if (response.status === 304) {
    discard(response)
    for (const name of ['etag', 'last-modified']) {
      const value = response.headers.get(name)
      if (value) out.set(name, value)
    }
    return new Response(null, { status: 304, headers: out })
  }

  if (response.status !== 200) {
    discard(response)
    return errorResponse(502, 'media upstream failed')
  }

  if (!servedImageType(response)) {
    discard(response)
    return errorResponse(502, 'media upstream sent a non-image')
  }
  out.set('x-content-type-options', 'nosniff')

  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = response.headers.get(name)
    if (value) out.set(name, value)
  }
  if (method === 'HEAD') {
    discard(response)
    return new Response(null, { status: response.status, headers: out })
  }
  return new Response(response.body, { status: response.status, headers: out })
}

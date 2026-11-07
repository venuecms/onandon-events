import { mediaUpstreamHref } from '#/lib/media/url'

// Server half of the same-origin media rewrite described in lib/media/url.ts:
// fetch the image from venuecms and re-serve it from this origin, so the
// browser never evaluates a cross-origin policy for it.
//
// Kept out of the route file so it can be tested against a stub fetch; the
// route at src/routes/api/v2/media/$.ts is a two-line delegation.

// How long to wait on venuecms for *response headers* before giving the
// viewer a 504. Deliberately not an AbortSignal.timeout() on the whole
// exchange: that signal stays armed while the body streams, so a cover large
// enough to still be arriving at the deadline (the live ones run past a
// megabyte) would be aborted mid-transfer and painted as a broken image
// rather than returned as an error. The body is bounded by the platform's own
// function timeout instead.
const UPSTREAM_HEADERS_TIMEOUT_MS = 10_000

// Revalidation only. Nothing else is forwarded — in particular no `cookie`
// or `authorization`, since this proxy speaks to venuecms unauthenticated on
// behalf of every viewer, and forwarding a credential would let a viewer's
// session leak to a third party.
//
// `accept` and `range` are deliberately not forwarded either. Upstream
// ignores `accept` (checked: it returns the same JPEG for `image/avif`,
// `text/html`, and `*/*`), so negotiating buys nothing, and a request that
// could vary the body would make the shared `s-maxage` below unsound: with
// no `Vary`, one `Range: bytes=0-0` could park a 1-byte 206 under the plain
// path key for a day. Not varying at all is what makes a path-only cache key
// correct, and `<img>` never asks for a range anyway.
const FORWARDED_REQUEST_HEADERS = ['if-none-match', 'if-modified-since']

// Everything the viewer needs to cache the image. The upstream's own
// `cross-origin-resource-policy: same-origin` is dropped — it is the header
// that broke the load, and it is satisfied by construction now that the image
// comes from here. `set-cookie` is dropped because a cookie from venuecms has
// no business being set on this origin.
//
// `content-length` is deliberately absent. fetch transparently decodes a
// `content-encoding: gzip|br` body but leaves the *encoded* length on the
// headers, so copying it across would describe the compressed size of a body
// we are handing over decoded — a mismatch the client resolves by truncating.
// Letting the runtime frame the response keeps the two consistent.
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'etag', 'last-modified']

// The image types this proxy will re-serve, matched against the bare media
// type. An allowlist rather than an `image/` prefix because `image/svg+xml`
// is a scripting context: an SVG served from this origin runs script against
// this origin, where the session cookie lives, the moment a viewer opens the
// URL directly. venuecms covers are raster, so nothing legitimate is lost by
// refusing the one image type that is also a document.
const SERVED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
])

function servedImageType(response: Response): string | undefined {
  // Media types are case-insensitive and may carry parameters.
  const type = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase()
  return type && SERVED_IMAGE_TYPES.has(type) ? type : undefined
}

// Longer than the 60s upstream asks for. A media URL names one upload by its
// own generated id, so the bytes behind it do not change; the CDN copy is
// what keeps a card full of artist images off the network. max-age stays
// short so a replaced image is picked up within the hour by a viewer who
// already has it.
const MEDIA_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'

// A missing image is a stable answer and worth caching briefly, so one
// broken record cannot turn a popular page into a stream of upstream
// requests. Short, because an image can appear once the site uploads it.
const MISSING_CACHE_CONTROL = 'public, max-age=60, s-maxage=300'

function errorResponse(status: number, error: string): Response {
  return Response.json(
    { error },
    { status, headers: { 'cache-control': 'no-store' } },
  )
}

// An upstream body this handler will not forward still has to be released, or
// its connection stays checked out of the pool until GC gets to it.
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
  // The path alone names the image, and the rewrite never emits a query, so
  // a query here is only ever a cache-buster. Answering it would hand out an
  // unbounded supply of CDN keys for one image, each miss paying for a fresh
  // multi-megabyte upstream fetch.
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
      // venuecms serves these directly; a redirect would be an upstream
      // change that deserves a look rather than a silent second hop to
      // wherever it points.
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
    // Headers are in, so the deadline has done its job; leaving it armed
    // would abort the body as it streams.
    clearTimeout(deadline)
  }

  if (response.status === 404) {
    discard(response)
    return Response.json(
      { error: 'not found' },
      { status: 404, headers: { 'cache-control': MISSING_CACHE_CONTROL } },
    )
  }

  const out = new Headers({ 'cache-control': MEDIA_CACHE_CONTROL })

  // A revalidation hit carries no body and no content-type, so it is
  // answered before the image check below.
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

  // The path already bounds this to venuecms' media endpoint, but serving
  // only known raster types keeps a future upstream change — a JSON error
  // body behind a 200, or an uploaded SVG — from turning this route into a
  // general-purpose proxy or a scripting context on this origin.
  if (!servedImageType(response)) {
    discard(response)
    return errorResponse(502, 'media upstream sent a non-image')
  }
  // Belt and braces with the allowlist: whatever the type says, the browser
  // must not sniff the bytes into something executable.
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

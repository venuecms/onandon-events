import { apiBaseUrlFrom, publicApiBaseUrl } from './base-url'

// Paths the API serves now. Calendar clients poll the URL they were given
// forever, so these redirect (308, permanent) rather than disappear.

/**
 * The browser's base first, `API_BASE_URL` only as fallback: a 308 may be
 * stored by the client (RFC 7538), and `API_BASE_URL` is never meant to be published.
 */
function movedTo(request: Request): string | null {
  const here = new URL(request.url)
  // A base resolving to this host is skipped: a 308 to ourselves is a loop.
  // Compared by host, since a TLS-terminating proxy hands us plain http.
  for (const base of [
    publicApiBaseUrl(),
    apiBaseUrlFrom(process.env.API_BASE_URL),
  ]) {
    if (!base) continue
    const target = new URL(`${here.pathname}${here.search}`, base)
    if (target.host !== here.host) return target.toString()
  }
  return null
}

export function movedToApi(request: Request): Response {
  const location = movedTo(request)
  if (!location) {
    return new Response(
      `${new URL(request.url).pathname} is served by the API`,
      {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      },
    )
  }
  return new Response(null, {
    status: 308,
    headers: { location, 'cache-control': 'no-store' },
  })
}

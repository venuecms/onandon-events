import { publicApiBaseUrl } from './base-url'

// Two URLs this app used to serve and the API serves now: the saved-events
// calendar and the RSS feed. Both are addresses a viewer or a calendar client
// keeps — an .ics subscription polls the URL it was given forever — so they
// answer a redirect rather than disappearing.
//
// 308 and not 302: the method and the path have to survive, and the move is
// permanent. `no-store`, because which answer this gives depends on
// configuration that can change without the path changing.

/**
 * Where the API serves the same path, or null when it is not elsewhere.
 *
 * `API_BASE_URL` as well as the browser's origin, because this runs on the
 * server: in the proxied deployment the browser's is empty, and answering 404
 * on the strength of that would strand every subscription the moment a rewrite
 * stopped winning the path — which is the failure this route exists to prevent.
 */
function movedTo(request: Request): string | null {
  const base = process.env.API_BASE_URL ?? publicApiBaseUrl()
  if (!base) return null
  const here = new URL(request.url)
  const target = new URL(`${here.pathname}${here.search}`, base)
  // Nothing to redirect to when the API answers on this very host — that is
  // the proxied deployment, where a rewrite in front of this app owns the path
  // and reaching this handler at all means the rewrite is missing. Saying so
  // is the one safe answer: pointing a 308 at ourselves is a loop a calendar
  // client would follow until it gave up.
  //
  // Hosts, not origins: behind a proxy that terminates TLS the request
  // reaching this process is plain http while the configured base is https, so
  // comparing origins would call the two different and emit exactly that loop.
  return target.host === here.host ? null : target.toString()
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

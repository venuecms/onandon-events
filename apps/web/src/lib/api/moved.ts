import { apiBaseUrlFrom, publicApiBaseUrl } from './base-url'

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
 * The *browser's* base first, and `API_BASE_URL` only as the fallback — the
 * reverse of every other read here. A 308 may be remembered: RFC 7538 lets a
 * client replace its stored URL with the target, and an .ics subscription is
 * exactly such a client. `API_BASE_URL` is the render's private shortcut
 * straight at the service, a hostname DEPLOY.md promises stays renameable
 * because nothing publishes it; handing it to a calendar client would publish
 * it to every subscriber. It stays as the fallback because answering 404
 * instead would strand the subscription outright, which is worse.
 */
function movedTo(request: Request): string | null {
  const here = new URL(request.url)
  // In order, and the first that is somewhere else wins. A base that resolves
  // to this very host is no answer: that is the proxied deployment, where a
  // rewrite in front of this app owns the path and reaching this handler means
  // the rewrite is missing — and a 308 at ourselves is a loop a calendar
  // client would follow until it gave up. The render's own variable is still
  // tried after it, since it names the service directly and a 404 strands the
  // subscription outright.
  //
  // Hosts, not origins: behind a proxy that terminates TLS the request
  // reaching this process is plain http while the configured base is https, so
  // comparing origins would call the two different and emit exactly that loop.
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

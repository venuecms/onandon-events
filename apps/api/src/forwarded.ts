// The request as the client made it, which is not the request that reaches
// this process. Every arrangement this service is deployed in terminates TLS
// in front of it, so the URL it is handed says `http` however the browser
// asked — and anything derived from that URL publishes it: the feed's
// `atom:link rel="self"`, the origin the ics and RSS documents link back to.
// A subscriber keeps those.
//
// Applied at the entry points rather than inside the app, because a Request's
// url is read-only: the only place it can be corrected is where the Request is
// made. Platform-neutral — a proxy in front is not one host's habit — so this
// is not in `src/deploy/`.

/** `x-forwarded-proto`, or nothing if the header says nothing usable. */
function forwardedScheme(request: Request): 'http' | 'https' | undefined {
  // A proxy chain appends rather than replaces, so the first entry is the one
  // the client actually spoke.
  const [first] = (request.headers.get('x-forwarded-proto') ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
  return first === 'https' || first === 'http' ? first : undefined
}

/**
 * The same request with the scheme the client used, or the request itself when
 * there is nothing to correct — identity on purpose, so a deployment with no
 * proxy pays nothing and the body is not copied.
 */
export function withForwardedProto(request: Request): Request {
  const scheme = forwardedScheme(request)
  if (scheme === undefined) return request
  const url = new URL(request.url)
  if (url.protocol === `${scheme}:`) return request
  url.protocol = `${scheme}:`
  return new Request(url, request)
}

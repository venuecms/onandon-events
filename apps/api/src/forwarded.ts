// Every deployment terminates TLS in front of this service, so the URL it is handed says `http` and the
// feed and ics documents would publish that. Applied at the entries: a Request's url is read-only.

function forwardedScheme(request: Request): 'http' | 'https' | undefined {
  // A proxy chain appends, so the first entry is the client's.
  const [first] = (request.headers.get('x-forwarded-proto') ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
  return first === 'https' || first === 'http' ? first : undefined
}

/** Returns the request itself when there is nothing to correct, so the body is not copied. */
export function withForwardedProto(request: Request): Request {
  const scheme = forwardedScheme(request)
  if (scheme === undefined) return request
  const url = new URL(request.url)
  if (url.protocol === `${scheme}:`) return request
  url.protocol = `${scheme}:`
  return new Request(url, request)
}

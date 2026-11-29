// Who the request came from, which this process never sees directly: every
// arrangement the service deploys in terminates TLS and proxies in front, so
// the socket's peer is that proxy. The answer is therefore only as trustworthy
// as the proxy is — a caller reaching the service without going through one can
// claim whatever it likes here — which is why what reads this is a traffic
// ceiling and never an authorization check.

/**
 * The structural slice read, so a caller with a Hono context or a plain
 * `Request` passes one without constructing anything.
 */
export interface AddressedRequest {
  headers: { get: (name: string) => string | null }
}

// Long enough for an IPv6 address with a zone id, short enough that a header
// stuffed with kilobytes never becomes a redis key.
const MAX_LENGTH = 64

/**
 * One address as it may become a redis key, or undefined when the value is
 * not usable as one.
 *
 * Lowercased so one caller is one bucket: IPv6 is written in either case, and
 * `2001:DB8::1` keyed apart from `2001:db8::1` is two budgets for one address.
 *
 * Exported because a caller that trusts an address from somewhere other than
 * these two headers — apps/api trusts one forwarded by its own front end — has
 * to hold it to the same cap, and a second spelling of this is how one of the
 * two stops capping.
 */
export function addressValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim().toLowerCase()
  if (trimmed === '' || trimmed.length > MAX_LENGTH) return undefined
  return trimmed
}

/**
 * The client's address as the proxy in front reports it, or undefined when
 * nothing does.
 *
 * `x-forwarded-for`'s *first* entry first, and the precedence is load-bearing.
 * Each hop appends, so the first entry is the client and every later one is a
 * proxy, while `x-real-ip` is a single value naming only the peer the nearest
 * proxy accepted. With two proxies in front — the deployed arrangement, where
 * a rewrite on the front end's origin carries browser traffic here —
 * `x-real-ip` is that rewrite's own address, the same for every viewer, so
 * preferring it would key every anonymous caller to one bucket. With a single
 * proxy the two agree, so reading the chain gives nothing up.
 */
export function clientAddress(request: AddressedRequest): string | undefined {
  const [first] = (request.headers.get('x-forwarded-for') ?? '').split(',')
  return (
    addressValue(first) ??
    addressValue(request.headers.get('x-real-ip') ?? undefined)
  )
}

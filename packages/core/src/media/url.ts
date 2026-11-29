// venuecms media responses carry `cross-origin-resource-policy: same-origin`,
// so display rewrites them onto this origin, where the route proxies them.

export const MEDIA_PROXY_PREFIX = '/api/v2/media/'

export const MEDIA_UPSTREAM_ORIGIN = 'https://app.venuecms.com'

// eslint-disable-next-line no-control-regex -- control characters are the point
const UNSAFE_IN_SEGMENT = /[\u0000-\u001f\u007f/\\]/

/**
 * Each segment is decoded before it is judged and re-encoded after, so `%2F`
 * and `%2e%2e` are rejected as what they decode to.
 */
function canonicalSegments(path: string): string[] | undefined {
  if (!path) return undefined
  const segments: string[] = []
  for (const raw of path.split('/')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      return undefined
    }
    if (!decoded || /^\.+$/.test(decoded) || UNSAFE_IN_SEGMENT.test(decoded)) {
      return undefined
    }
    segments.push(encodeURIComponent(decoded))
  }
  return segments
}

export function proxiedMediaHref(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return href
  }
  // `host` includes the port; credentials would make the host check read the
  // wrong part of the URL.
  if (
    url.protocol !== 'https:' ||
    url.host !== new URL(MEDIA_UPSTREAM_ORIGIN).host ||
    url.username ||
    url.password
  ) {
    return href
  }
  if (!url.pathname.startsWith(MEDIA_PROXY_PREFIX)) return href
  const segments = canonicalSegments(
    url.pathname.slice(MEDIA_PROXY_PREFIX.length),
  )
  if (!segments) return href
  // Query and hash are dropped: upstream ignores the query, and keeping it
  // would mint unbounded CDN keys for one image.
  return `${MEDIA_PROXY_PREFIX}${segments.join('/')}`
}

/** Re-canonicalised rather than trusted, so what was validated is what is fetched. */
export function mediaUpstreamHref(pathname: string): string | undefined {
  if (!pathname.startsWith(MEDIA_PROXY_PREFIX)) return undefined
  const segments = canonicalSegments(pathname.slice(MEDIA_PROXY_PREFIX.length))
  if (!segments) return undefined
  return `${MEDIA_UPSTREAM_ORIGIN}${MEDIA_PROXY_PREFIX}${segments.join('/')}`
}

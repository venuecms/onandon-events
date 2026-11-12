// venuecms serves a site's uploaded images from its app at
// app.venuecms.com/api/v2/media/<path>, and those responses carry
// `cross-origin-resource-policy: same-origin` with no
// `access-control-allow-origin`. A browser therefore refuses to paint them
// into a document on any other origin, so every artist image published in an
// extras sidecar — all of them, as of VEN-1051 — was being blocked.
//
// The fix is to stop asking the browser to cross an origin: a record's media
// URL is rewritten to the same path on *this* origin, and the route handler at
// src/routes/api/v2/media/$.ts proxies it back to venuecms server-side, where
// no cross-origin policy applies. Nothing is re-ingested — the stored record
// keeps its absolute URL and the swap happens at display time.

/** Same-origin path the proxy route serves, mirroring the upstream path. */
export const MEDIA_PROXY_PREFIX = '/api/v2/media/'

/** The one host this proxy will fetch from. */
export const MEDIA_UPSTREAM_ORIGIN = 'https://app.venuecms.com'

// What may never appear in a *decoded* path segment: a separator (so a
// segment cannot silently become two), a backslash, or a control character.
// eslint-disable-next-line no-control-regex -- control characters are the point
const UNSAFE_IN_SEGMENT = /[\u0000-\u001f\u007f/\\]/

/**
 * Splits a venuecms media path into canonically-encoded segments, or
 * undefined when it is not a path this app will proxy. The live shapes are
 * `cdn/<site>/<id>` and `sites/<siteId>/media/<file>`.
 *
 * Each segment is decoded before it is judged and re-encoded afterwards, so
 * the validator and upstream necessarily read the same path: `%2F` and
 * `%2e%2e` are rejected as the separator and traversal they decode to rather
 * than waved through as opaque characters. Encoding the result back is what
 * lets an ordinary filename containing a space or a non-ASCII character
 * through — refusing those would leave exactly the images this module exists
 * to unblock stranded on the cross-origin URL.
 */
function canonicalSegments(path: string): string[] | undefined {
  if (!path) return undefined
  const segments: string[] = []
  for (const raw of path.split('/')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      // Malformed percent-escape: no single reading to validate.
      return undefined
    }
    // No empty segment, no `.`/`..`, nothing that could climb out of the
    // media prefix or split into further segments.
    if (!decoded || /^\.+$/.test(decoded) || UNSAFE_IN_SEGMENT.test(decoded)) {
      return undefined
    }
    segments.push(encodeURIComponent(decoded))
  }
  return segments
}

/**
 * The href an `<img src>` should use for a record's media URL: the same path
 * on this origin when it points at venuecms' media endpoint, otherwise the
 * href untouched. Anything this app would refuse to proxy is left absolute,
 * since a direct load of it still works wherever the policy permits one.
 */
export function proxiedMediaHref(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return href
  }
  // `host` carries the port, so a non-default port is a different host and is
  // not proxied; credentials in the authority would make the hostname check
  // read the wrong part of the URL.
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
  // Query and hash are both dropped. The hash never reaches a server, and the
  // media endpoint ignores the query — checked against the live endpoint,
  // where `?w=200&q=80` returns the same full-size bytes. Since the path alone
  // identifies the image, keeping a query would only let anyone mint unlimited
  // distinct URLs for one image, each a CDN miss and a fresh upstream fetch.
  // The route rejects a query outright for the same reason.
  return `${MEDIA_PROXY_PREFIX}${segments.join('/')}`
}

/**
 * The upstream URL a proxied request maps to, or undefined when the path is
 * not a media path this proxy will fetch. The pathname is re-canonicalised
 * here rather than trusted, so what was validated is exactly what is
 * requested upstream.
 */
export function mediaUpstreamHref(pathname: string): string | undefined {
  if (!pathname.startsWith(MEDIA_PROXY_PREFIX)) return undefined
  const segments = canonicalSegments(pathname.slice(MEDIA_PROXY_PREFIX.length))
  if (!segments) return undefined
  return `${MEDIA_UPSTREAM_ORIGIN}${MEDIA_PROXY_PREFIX}${segments.join('/')}`
}

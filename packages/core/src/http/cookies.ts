/**
 * One cookie's value out of a `Cookie` header, or undefined when the header
 * does not carry it.
 *
 * Here because auth reads the session cookie from a request it is handed
 * rather than from a framework's request helper (VEN-1109), and the Hono
 * service of VEN-1111 reads it the same way. The semantics are the ones
 * TanStack's `getCookie` had, since that is what this replaced: first
 * occurrence wins, surrounding whitespace is dropped, and the value is
 * percent-decoded — tolerantly, because a cookie is the one input a viewer
 * edits by hand and `decodeURIComponent` throws on a malformed escape.
 */
export function cookieValue(
  header: string | null | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    if (pair.slice(0, eq).trim() !== name) continue
    return decodeCookieValue(pair.slice(eq + 1).trim())
  }
  return undefined
}

function decodeCookieValue(raw: string): string {
  if (!raw.includes('%')) return raw
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

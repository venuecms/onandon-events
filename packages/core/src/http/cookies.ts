/**
 * First occurrence wins. A malformed escape is returned raw rather than thrown,
 * since a viewer can hand-edit a cookie.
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

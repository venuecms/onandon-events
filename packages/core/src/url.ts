export { isDid, safeHref } from '@onandon/events-contracts/primitives'

const SAFE_SCHEMES = new Set(['http:', 'https:'])

// `www.` is not part of a site's identity; the one rule for "same site".
export function bareHost(host: string): string {
  const lower = host.toLowerCase()
  return lower.startsWith('www.') ? lower.slice(4) : lower
}

// mailto: can't execute script, so descriptions allow it; structural links use safeHref.
const SAFE_DESCRIPTION_SCHEMES = new Set([...SAFE_SCHEMES, 'mailto:'])

export function safeDescriptionHref(
  url: string | undefined | null,
): string | undefined {
  if (!url) return undefined
  try {
    return SAFE_DESCRIPTION_SCHEMES.has(new URL(url).protocol) ? url : undefined
  } catch {
    return undefined
  }
}

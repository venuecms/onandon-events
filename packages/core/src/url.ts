// Links (artist pages, event ticket/website URIs) originate from arbitrary
// ATProto repos, so they are untrusted. Only surface a value as an anchor href
// when we can confirm it is an http(s) URL; anything else (javascript:, data:,
// at:// which isn't browser-navigable, garbage) is dropped so it renders as
// plain text instead.
//
// Both rules are @onandon/events-contracts': they gate API input (a venue claim's link,
// every DID route param) as much as rendering, and a value the API accepts and
// the renderer refuses is a bug either way round. Re-exported from here so
// core's own callers keep their import path.
export { isDid, safeHref } from '@onandon/events-contracts/primitives'

const SAFE_SCHEMES = new Set(['http:', 'https:'])

// `www.` is not part of a site's identity: a label of `luuur.se` pointing at
// `http://www.luuur.se` is the same destination. One spelling of that rule,
// shared by the markdown link-misdirection check and the venue header's site
// label (VEN-1075) so "what counts as the same site" cannot drift between
// them. Lowercased because hosts are case-insensitive and the comparisons
// its callers make are string equality.
export function bareHost(host: string): string {
  const lower = host.toLowerCase()
  return lower.startsWith('www.') ? lower.slice(4) : lower
}

// Descriptions carry mail addresses as well as web links — a venue's booking
// address, published as a `mailto:` richtext facet or simply typed into the
// prose. `mailto:` cannot execute script and cannot act on this origin, so
// the only thing dropping it bought was an unclickable address (VEN-1004).
// Everything structural — routes, store keys, CDN image paths — keeps using
// safeHref, where a non-navigable scheme has no business at all.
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

// Links (artist pages, event ticket/website URIs) originate from arbitrary
// ATProto repos, so they are untrusted. Only surface a value as an anchor href
// when we can confirm it is an http(s) URL; anything else (javascript:, data:,
// at:// which isn't browser-navigable, garbage) is dropped so it renders as
// plain text instead.
const SAFE_SCHEMES = new Set(['http:', 'https:'])

export function safeHref(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    return SAFE_SCHEMES.has(new URL(url).protocol) ? url : undefined
  } catch {
    return undefined
  }
}

// The one DID shape the app trusts in routes, server-fn input, store keys,
// and CDN image paths. No '%': a percent-encoded separator must not survive
// into any of those contexts.
const SAFE_DID = /^did:[a-z0-9]+:[A-Za-z0-9._:-]+$/

export function isDid(value: string): boolean {
  return SAFE_DID.test(value)
}

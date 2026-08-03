// Links (artist pages, event ticket/website URIs) originate from arbitrary
// ATProto repos, so they are untrusted. Only surface a value as an anchor href
// when we can confirm it is an http(s) URL; anything else (javascript:, data:,
// at:// which isn't browser-navigable, garbage) is dropped so it renders as
// plain text instead.
const SAFE_SCHEMES = new Set(["http:", "https:"]);

export function safeHref(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  try {
    return SAFE_SCHEMES.has(new URL(url).protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

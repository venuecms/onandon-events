// Where to send the viewer after sign-in. The value round-trips through the
// OAuth `state` parameter and the /login search string, so it is untrusted on
// both ends: anything but an app-internal path must collapse to "no opinion"
// (the caller falls back to /) or the login flow becomes an open redirect.

// The OAuth state parameter travels in the authorize URL; a path long enough
// to matter here is not one the app ever produces.
const MAX_RETURN_TO_LENGTH = 512

// Only printable ASCII travels: control characters would ride into a
// Location header (CR/LF splitting), and a raw non-ASCII byte makes the
// header constructor itself throw — after the session was already stored.
// Percent-encoded forms of the same characters are ASCII and pass.
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/

// Landing back on the auth routes would loop (/login redirects a signed-in
// viewer to returnTo) or re-enter the OAuth machinery.
const FORBIDDEN_PREFIXES = ['/login', '/oauth']

export function sanitizeReturnTo(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (raw.length === 0 || raw.length > MAX_RETURN_TO_LENGTH) return undefined
  // Only a same-origin absolute path qualifies: `//host` is scheme-relative,
  // browsers treat `\` as `/` when parsing URLs (so `/\host` is `//host`
  // too), and anything not starting with `/` could carry a scheme.
  if (!raw.startsWith('/') || raw.startsWith('//')) return undefined
  if (raw.includes('\\')) return undefined
  if (!PRINTABLE_ASCII.test(raw)) return undefined
  if (FORBIDDEN_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
    return undefined
  }
  return raw
}

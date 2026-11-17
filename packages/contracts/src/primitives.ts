// The coercion rules the API's input schemas are built from. They live here,
// not in apps/web, because a schema and the app's own route-level validation
// have to agree on what "a filter param" is down to the trimming; re-exported
// from their old homes so nothing has to learn a new import path.

// Non-string scalars have to be accepted, not discarded: the router parses
// search params with JSON.parse, so `?lat=52.51`, `?radius=25`, `?q=2026` and
// `?tag=123` all arrive as numbers and `?q=true` as a boolean. Rejecting
// those by type dropped them from the validated search, which the router then
// wrote back to the URL — geo filtering (lat/lng/radius) could never survive
// a navigation, and searching for a year cleared the box.
export function cleanParam(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : undefined
  }
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v && v !== 'all' ? v : undefined
}

// Numeric companion to cleanParam: a user-supplied value coerced to a finite
// number, or undefined when absent or unparseable. Only numbers and strings
// are candidates — `Number()` over anything else is a trap, turning `?lat=[]`
// into 0 and `?lat=[52.5]` into 52.5 rather than rejecting both.
export function numberParam(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined
  }
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : undefined
}

// Unlike cleanParam this keeps 'all' and rejects non-strings: it reads record
// fields, where the Select sentinel is not a sentinel but a venue's name.
export function cleanStr(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

export function clampLimit(
  limit: number | undefined,
  fallback: number,
  max: number,
): number {
  if (!limit || !Number.isFinite(limit)) return fallback
  return Math.min(Math.max(Math.trunc(limit), 1), max)
}

const SAFE_SCHEMES = new Set(['http:', 'https:'])

export function safeHref(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try {
    return SAFE_SCHEMES.has(new URL(url).protocol) ? url : undefined
  } catch {
    return undefined
  }
}

const SAFE_DID = /^did:[a-z0-9]+:[A-Za-z0-9._:-]+$/

export function isDid(value: string): boolean {
  return SAFE_DID.test(value)
}

// More than anyone picks by hand: the bound is for a URL anyone can write.
const MAX_TAG_FILTERS = 50

// One value (every link written before tags were multi-select) or several.
// Deduped the way tags are stored, lowercased, first spelling kept. Nothing
// selected is undefined rather than [], so truthiness still means "filtering".
export function tagParam(value: unknown): string[] | undefined {
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of Array.isArray(value) ? value : [value]) {
    const tag = cleanParam(entry)
    if (!tag || seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    out.push(tag)
    if (out.length === MAX_TAG_FILTERS) break
  }
  return out.length > 0 ? out : undefined
}

// Coordinates are stored at fixed precision — enough to place a venue to ~10 m,
// and stable enough that a selected city can be recognized from the coordinates
// alone, which is what lets the city list compare a stored pick against one.
export function coordParam(n: number): number {
  return Number(n.toFixed(4))
}

// The one answer to "can these coordinates be used as a location": inside WGS84
// bounds (maplibre throws outside them) and not the 0,0 missing-coordinate
// sentinel, whose plot drags a viewport into the Atlantic.
export function usableCoords(lat: number, lng: number): boolean {
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false
  return !(lat === 0 && lng === 0)
}

// What the store and the map accept as a coordinate string: the grammar
// Number() and a SQL ::float8 cast agree on, minus the exotica Number() alone
// admits. Kept as pattern source because the pg reader embeds it in a POSIX `~`
// match, and the digit counts are bounded so every accepted string casts to
// float8 without overflow or underflow — '1e999' and '1e200000' aborted the
// statement.
//
// Here rather than beside the readers because the compose contract validates a
// geocoder's answer against it: a coordinate the writer accepts and the readers
// then drop is an event indexed with a pin that never plots.
export const FINITE_NUMBER_RE = String.raw`^[ \t]*[+-]?([0-9]{1,60}(\.[0-9]{0,60})?|\.[0-9]{1,60})([eE][+-]?[0-9]{1,2})?[ \t]*$`
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

// The same question `usableCoords` answers, asked of the *strings* the lexicon
// publishes coordinates as — which is the form a geocoder's answer is carried
// and stored in.
//
// Through the grammar above rather than `Number()`, which also reads '0x3B',
// '1e999' and ' ' (as 0): every one of those is a pair the writer would accept
// and every reader would then drop.
export function usableCoordStrings(lat: string, lng: string): boolean {
  if (!FINITE_NUMBER.test(lat) || !FINITE_NUMBER.test(lng)) return false
  const [la, ln] = [Number(lat), Number(lng)]
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false
  return usableCoords(la, ln)
}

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

// Where to send the viewer after sign-in. The value round-trips through the
// OAuth `state` parameter and the /login search string, so it is untrusted on
// both ends: anything but an app-internal path must collapse to "no opinion"
// (the caller falls back to /) or the login flow becomes an open redirect.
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

export const MAX_INTERESTS = 8
// Longer than any real tag; a value past this is index noise or a forged
// payload, and it would otherwise be stored and rendered verbatim.
const MAX_INTEREST_LENGTH = 64

// The one identity rule for an interest tag, shared with the welcome screen's
// chip dedup, so "already selected" and "already saved" cannot disagree.
export function tagKey(tag: string): string {
  return tag.trim().toLowerCase()
}

// Normalized through cleanParam, deduped by tagKey (first spelling wins),
// capped. Applied on read as well as write, so a hand-edited or stale payload
// can't balloon the chip row or hold a cap slot with a tag no chip renders.
export function normalizeInterests(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const value = cleanParam(tag)
    if (!value || value.length > MAX_INTEREST_LENGTH) continue
    const key = tagKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= MAX_INTERESTS) break
  }
  return out
}

// The tags an event is composed with, normalized the way the index stores
// them: trimmed, the hash a viewer types stripped, deduped by tagKey with the
// first spelling kept. Not capped here — the schema rejects an over-long list
// rather than silently publishing fewer tags than were typed.
export function normalizeEventTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().replace(/^#+/, '').trim()
    if (!tag) continue
    const key = tagKey(tag)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
}

// Standard base64, padded, no line breaks — what btoa produces and what
// Buffer.from(…, 'base64') must read back byte for byte. Matched rather than
// decoded because Buffer's decoder is lenient: it skips characters it does not
// recognize, so a mangled upload would become a shorter valid image instead of
// an error.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export function isBase64(value: string): boolean {
  return value.length % 4 === 0 && BASE64.test(value)
}

// How many bytes a base64 string decodes to, from its length alone, so a size
// cap can be applied before anything allocates the decoded copy.
export function base64Bytes(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return (value.length / 4) * 3 - padding
}

// The region the viewer picked during onboarding, as the feed's geo params.
// Shared with the account-prefs payload, so parseRegion is the one gate both
// localStorage and the server fn input pass through.
export type SavedRegion = { lat: number; lng: number; city?: string }

export function parseRegion(value: unknown): SavedRegion | null {
  if (typeof value !== 'object' || value === null) return null
  const { lat, lng, city } = value as {
    lat?: unknown
    lng?: unknown
    city?: unknown
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat)) return null
  if (typeof lng !== 'number' || !Number.isFinite(lng)) return null
  if (!usableCoords(lat, lng)) return null
  // coordParam keeps every copy of a region byte-identical to the form every
  // other store holds, so one read back from storage compares equal to the one
  // picked.
  const region: SavedRegion = { lat: coordParam(lat), lng: coordParam(lng) }
  if (typeof city === 'string') {
    const cleaned = cleanParam(city)
    if (cleaned) region.city = cleaned
  }
  return region
}

// The one shape gate for an interests payload, shared between localStorage and
// the account-prefs server fn. null means "not an interests list at all"; the
// caller decides whether that degrades or rejects.
export function parseInterests(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((t): t is string => typeof t === 'string')) return null
  return normalizeInterests(value)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

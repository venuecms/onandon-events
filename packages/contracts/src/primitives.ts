// Accepts numbers and booleans: the router JSON.parses search params, so
// `?lat=52.51` or `?q=2026` arrive non-string and must survive navigation.
export function cleanParam(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : undefined
  }
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v && v !== 'all' ? v : undefined
}

// Only numbers and strings: `Number([52.5])` would read as 52.5.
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

// Keeps 'all' and rejects non-strings: it reads record fields, where 'all' can
// be a venue's name.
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

const MAX_TAG_FILTERS = 50

// One value or several. Nothing selected is undefined, not [], so truthiness
// means "filtering".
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

// Four decimals, ~11m: the precision a map link and a pin key carry.
export function coordParam(n: number): number {
  return Number(n.toFixed(4))
}

// Public reads are cached under a key built from their filters, so a coordinate
// has to name a cell another viewer will ask for rather than a point only this
// request will. 0.01° is ~1.1km of latitude: a tenth of the 10km radius the
// picker offers at its narrowest, and nothing at the 100km default.
export const GEO_GRID_DEG = 0.01

export function gridCoord(n: number): number {
  return coordParam(Math.round(n / GEO_GRID_DEG) * GEO_GRID_DEG)
}

// Inside WGS84 (maplibre throws outside) and not the 0,0 missing sentinel.
export function usableCoords(lat: number, lng: number): boolean {
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false
  return !(lat === 0 && lng === 0)
}

// Usable as given and still usable once snapped, since storing snaps it: a
// point half a cell from the null island becomes the 0,0 the readers take for
// "no coordinates".
export function usableGridCoords(lat: number, lng: number): boolean {
  return usableCoords(lat, lng) && usableCoords(gridCoord(lat), gridCoord(lng))
}

// Pattern source, since the pg reader embeds it in a POSIX `~` match; digit
// counts are bounded so every accepted string casts to float8 without overflow.
export const FINITE_NUMBER_RE = String.raw`^[ \t]*[+-]?([0-9]{1,60}(\.[0-9]{0,60})?|\.[0-9]{1,60})([eE][+-]?[0-9]{1,2})?[ \t]*$`
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

// Through the grammar rather than `Number()`, which accepts '0x3B', '1e999'
// and ' ' that every reader would then drop.
export function usableCoordStrings(lat: string, lng: string): boolean {
  if (!FINITE_NUMBER.test(lat) || !FINITE_NUMBER.test(lng)) return false
  const [la, ln] = [Number(lat), Number(lng)]
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false
  return usableCoords(la, ln)
}

const MAX_RETURN_TO_LENGTH = 512

// Printable ASCII only: CR/LF would split the Location header and non-ASCII
// makes its constructor throw after the session is stored.
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/

// These would loop or re-enter the OAuth flow.
const FORBIDDEN_PREFIXES = ['/login', '/oauth']

// Untrusted at both ends: anything but an app-internal path must become
// undefined, or login is an open redirect.
export function sanitizeReturnTo(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (raw.length === 0 || raw.length > MAX_RETURN_TO_LENGTH) return undefined
  // `//host` is scheme-relative, and browsers read `\` as `/`.
  if (!raw.startsWith('/') || raw.startsWith('//')) return undefined
  if (raw.includes('\\')) return undefined
  if (!PRINTABLE_ASCII.test(raw)) return undefined
  if (FORBIDDEN_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
    return undefined
  }
  return raw
}

export const MAX_INTERESTS = 8
const MAX_INTEREST_LENGTH = 64

// Shared with the welcome screen's chip dedup, so "selected" and "saved" agree.
export function tagKey(tag: string): string {
  return tag.trim().toLowerCase()
}

// Applied on read as well as write, so a stale payload can't balloon the chip row.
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

// Not capped: the schema rejects an over-long list rather than dropping tags.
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

// Matched rather than decoded: Buffer's decoder skips unknown characters, so a
// mangled upload would become a shorter valid image.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export function isBase64(value: string): boolean {
  return value.length % 4 === 0 && BASE64.test(value)
}

// From the length alone, so a cap applies before decoding allocates.
export function base64Bytes(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return (value.length / 4) * 3 - padding
}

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
  if (!usableGridCoords(lat, lng)) return null
  const region: SavedRegion = { lat: gridCoord(lat), lng: gridCoord(lng) }
  if (typeof city === 'string') {
    const cleaned = cleanParam(city)
    if (cleaned) region.city = cleaned
  }
  return region
}

// null means "not an interests list"; the caller decides whether to degrade or reject.
export function parseInterests(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((t): t is string => typeof t === 'string')) return null
  return normalizeInterests(value)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

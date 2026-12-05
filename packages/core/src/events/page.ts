import { clampLimit } from '@onandon/events-contracts/primitives'

export { clampLimit } from '@onandon/events-contracts/primitives'

export const DEFAULT_PAGE_SIZE = 24
export const MAX_PAGE_SIZE = 100
/** The shorter page the event page's "more from this venue" rail reads. */
export const PREVIEW_PAGE_SIZE = 12

// A shared page's key carries its limit, so every size a caller may ask for is
// a page of its own in redis. These are the sizes this app's readers ask for,
// and the type is what keeps a reader from quietly asking for another: any
// other size is answered without a shared entry.
export const CACHEABLE_PAGE_SIZES = [
  PREVIEW_PAGE_SIZE,
  DEFAULT_PAGE_SIZE,
] as const

export type CacheablePageSize = (typeof CACHEABLE_PAGE_SIZES)[number]

// Sort key (bucket, startMs, uri): the uri is a total-order tiebreak.
type CursorKey = {
  bucket: 0 | 1
  t: number
  uri: string
}

// Pins the first page's clock so an event can't flip from upcoming to past
// between pages.
export type FeedCursor = CursorKey & { nowMs: number }

// Must stay CACHE_TTL_SECONDS (cache.ts), which this module may not import: it
// is re-exported into the client bundle. cache.test.ts holds the two in step.
export const FEED_CLOCK_QUANTUM_MS = 120_000

// Flooring the pinned clock is what makes a cursor page shareable: two scroll
// sessions started in the same cache window address the same page instead of
// one each. The cost is that an event keeps leading the feed for a window after
// it starts — longer wherever a cached page outlives the window it was built in.
export function feedClockMs(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / FEED_CLOCK_QUANTUM_MS) * FEED_CLOCK_QUANTUM_MS
}

// Tighter than Date's ±8.64e15: toISOString renders years outside 0001–9999 in
// an expanded form Postgres rejects.
export const MAX_PG_ISO_MS = Date.parse('9999-12-31T23:59:59.999Z')
export const MIN_PG_ISO_MS = Date.parse('0001-01-01T00:00:00.000Z')

export type FeedKey = {
  t: number
  uri: string
}

function keyOf(k: FeedKey, nowMs: number): CursorKey {
  return { bucket: k.t >= nowMs ? 0 : 1, t: k.t, uri: k.uri }
}

// Undated events sort with t = Infinity, which needs a round-tripping form.
function encodeT(t: number): string {
  return t === Number.POSITIVE_INFINITY ? 'inf' : String(t)
}

function decodeT(raw: string): number | null {
  if (raw === 'inf') return Number.POSITIVE_INFINITY
  const t = Number(raw)
  return Number.isFinite(t) ? t : null
}

export function encodeCursor(cursor: FeedCursor): string {
  return `v1|${cursor.nowMs}|${cursor.bucket}|${encodeT(cursor.t)}|${cursor.uri}`
}

// null for anything unparseable. The bucket is derived from (t, nowMs), never
// trusted from a client-supplied cursor.
export function decodeCursor(
  cursor: string | undefined | null,
): FeedCursor | null {
  if (!cursor) return null
  const [version, nowRaw, bucket, t, ...uriParts] = cursor.split('|')
  if (version !== 'v1' || !uriParts.length) return null
  const nowMs = Number(nowRaw)
  // The readers clamp `t`, but render the clock as it stands, so one they
  // cannot render is refused here — the request reads as a first page.
  if (!(nowMs >= MIN_PG_ISO_MS && nowMs <= MAX_PG_ISO_MS)) return null
  if (bucket !== '0' && bucket !== '1') return null
  const decodedT = decodeT(t)
  if (decodedT === null) return null
  const uri = uriParts.join('|')
  if (!uri) return null
  return { nowMs, ...keyOf({ t: decodedT, uri }, nowMs) }
}

// From a sort key, not an event: a page whose rows vanished before hydration
// must still hand back a resume point.
export function cursorOfFeedKey(key: FeedKey, nowMs: number): string {
  return encodeCursor({ nowMs, ...keyOf(key, nowMs) })
}

// A re-upserted event can still move between pages mid-session.
export function dedupeByUri<T extends { uri: string }>(events: T[]): T[] {
  const seen = new Set<string>()
  return events.filter((e) => {
    if (seen.has(e.uri)) return false
    seen.add(e.uri)
    return true
  })
}

export function normalizePageRequest(request: {
  cursor?: string | null
  limit?: number
}) {
  const resume = decodeCursor(request.cursor)
  return {
    resume,
    cursor: resume ? request.cursor : undefined,
    limit: clampLimit(request.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
    // The one clock for this scroll session: read back off the cursor verbatim,
    // or minted here. Both the bucket predicate and the cursor the page mints
    // have to be this exact value or a page can repeat or skip.
    nowMs: resume ? resume.nowMs : feedClockMs(),
  }
}

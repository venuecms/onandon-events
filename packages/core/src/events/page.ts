import { clampLimit } from '@onandon/events-contracts/primitives'

export { clampLimit } from '@onandon/events-contracts/primitives'

export const DEFAULT_PAGE_SIZE = 24
export const MAX_PAGE_SIZE = 100

// Sort key (bucket, startMs, uri): the uri is a total-order tiebreak.
type CursorKey = {
  bucket: 0 | 1
  t: number
  uri: string
}

// Pins the first page's clock so an event can't flip from upcoming to past
// between pages.
export type FeedCursor = CursorKey & { nowMs: number }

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
  if (!Number.isFinite(nowMs)) return null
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
  }
}

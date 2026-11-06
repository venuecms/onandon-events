import { refKey } from './parse'

export const DEFAULT_PAGE_SIZE = 24
export const MAX_PAGE_SIZE = 100

// Keyset cursor for feed pagination. The sort key is (bucket, startMs, uri):
// upcoming events first in start order, then past events in start order, with
// the uri as a total-order tiebreak so equal timestamps paginate
// deterministically.
type CursorKey = {
  bucket: 0 | 1
  t: number
  uri: string
}

// The wire cursor also pins the clock the first page was served under. Every
// later page of the same scroll session sorts and buckets with that same
// nowMs, so an event whose start time passes mid-session cannot flip from
// upcoming to past between pages — the order is stable by construction, and
// pages can neither skip nor duplicate on account of the clock.
export type FeedCursor = CursorKey & { nowMs: number }

// The (t, uri) half of a sort key — everything needed to order an event in
// the feed without its payload. What the SQL keyset page selects alongside
// each row, so the next cursor is built from the window's last sort key
// rather than from a hydrated event (see cursorOfFeedKey).
export type FeedKey = {
  t: number
  uri: string
}

function keyOf(k: FeedKey, nowMs: number): CursorKey {
  return { bucket: k.t >= nowMs ? 0 : 1, t: k.t, uri: k.uri }
}

// Undated events sort with t = Infinity, so the timestamp field needs a
// textual form that round-trips it.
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

// Returns null for anything that doesn't parse — an unknown version or a
// mangled cursor degrades to the first page instead of throwing.
//
// The bucket is *derived* from (t, nowMs), not taken from the wire. Cursors
// come back from the client, so a hand-edited one could otherwise carry a
// bucket that contradicts its own timestamp — and the store's keyset walk
// turns that into a score range starting in the wrong bucket, serving past
// events as upcoming. The wire field is still required and validated, so the
// format stays stable and a garbled cursor is still rejected rather than
// quietly reinterpreted; it just cannot outvote the timestamp it travels with.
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

// One clamp for every user-supplied limit: falls back on absent/zero/NaN,
// truncates, and bounds to [1, max].
export function clampLimit(
  limit: number | undefined,
  fallback: number,
  max: number,
): number {
  if (!limit || !Number.isFinite(limit)) return fallback
  return Math.min(Math.max(Math.trunc(limit), 1), max)
}

// The cursor that addresses a feed position — what a page hands back so the
// next one resumes immediately after it. Taken from a sort key rather than an
// event on purpose: a page whose rows vanished between the keyset read and
// the hydration still has to hand back somewhere to resume from, or the
// infinite scroll stops with candidates still to come.
export function cursorOfFeedKey(key: FeedKey, nowMs: number): string {
  return encodeCursor({ nowMs, ...keyOf(key, nowMs) })
}

// Client-side flatten for infinite pages: defense in depth against repeats —
// the cursor's frozen clock already prevents clock-induced duplicates, but a
// re-upserted event can still legitimately move between pages mid-session.
export function dedupeByUri<T extends { uri: string }>(events: T[]): T[] {
  const seen = new Set<string>()
  return events.filter((e) => {
    if (seen.has(e.uri)) return false
    seen.add(e.uri)
    return true
  })
}

// The event page's "More events from this account" strip (VEN-1037): the
// account's other events, with the event the page is about taken out. By
// (did, rkey) rather than by uri — the store can hold one record under two
// collection variants (see refKey), and a uri comparison would keep the
// current event's twin in a strip that exists to show *other* events, as a
// duplicate card at that.
export function moreEventsFrom<T extends { did: string; rkey: string }>(
  events: T[],
  current: { did: string; rkey: string },
  limit: number,
): T[] {
  const seen = new Set([refKey(current.did, current.rkey)])
  const out: T[] = []
  for (const e of events) {
    if (out.length === limit) break
    const key = refKey(e.did, e.rkey)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(e)
  }
  return out
}

// A page request as it should key a cache: junk cursors and limits would each be
// a separate entry for an answer the store reads the same way. A cursor that
// does not decode asks for a first page.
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

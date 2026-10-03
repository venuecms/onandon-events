import { startInstantMs } from './parse'
import type { VenueEvent } from './types'

export const DEFAULT_PAGE_SIZE = 24
export const MAX_PAGE_SIZE = 100

export type EventPage = {
  events: VenueEvent[]
  nextCursor: string | null
}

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

function sortKey(e: VenueEvent, nowMs: number): CursorKey {
  const t = startInstantMs(e.startsAt)
  return { bucket: t >= nowMs ? 0 : 1, t, uri: e.uri }
}

function compareKeys(a: CursorKey, b: CursorKey): number {
  if (a.bucket !== b.bucket) return a.bucket - b.bucket
  if (a.t !== b.t) return a.t - b.t
  return a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0
}

// Same ordering the feed has always used (upcoming ascending, then past),
// plus the uri tiebreak keyset pagination needs.
export function compareEventsForFeed(
  a: VenueEvent,
  b: VenueEvent,
  nowMs: number,
): number {
  return compareKeys(sortKey(a, nowMs), sortKey(b, nowMs))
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
  return { nowMs, bucket: bucket === '0' ? 0 : 1, t: decodedT, uri }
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

// Slice one page out of the already-filtered, already-sorted feed. Keyset
// semantics (skip everything at or before the cursor key) keep pages stable
// while the underlying set shifts: an insert or eviction before the cursor
// can't skip or duplicate the items after it, unlike an offset. `nowMs` must
// be the same clock the array was sorted under — for cursor pages, that is
// the cursor's own frozen clock (see decodeCursor / fetchEvents).
export function paginateEvents(
  sorted: VenueEvent[],
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): EventPage {
  const after = decodeCursor(opts.cursor)
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const from = after
    ? sorted.findIndex((e) => compareKeys(sortKey(e, nowMs), after) > 0)
    : 0
  if (from === -1) return { events: [], nextCursor: null }
  const events = sorted.slice(from, from + limit)
  const hasMore = from + limit < sorted.length
  return {
    events,
    nextCursor: hasMore
      ? encodeCursor({ nowMs, ...sortKey(events[events.length - 1], nowMs) })
      : null,
  }
}

// Client-side flatten for infinite pages: defense in depth against repeats —
// the cursor's frozen clock already prevents clock-induced duplicates, but a
// re-upserted event can still legitimately move between pages mid-session.
export function dedupeByUri(events: VenueEvent[]): VenueEvent[] {
  const seen = new Set<string>()
  return events.filter((e) => {
    if (seen.has(e.uri)) return false
    seen.add(e.uri)
    return true
  })
}

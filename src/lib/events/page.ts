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

// The (t, uri) half of a sort key — everything needed to order an event in
// the feed without its payload. The store's feed-order index stores exactly
// this, which is what lets a page be sliced before any event body is read.
export type FeedKey = {
  t: number
  uri: string
}

function keyOf(k: FeedKey, nowMs: number): CursorKey {
  return { bucket: k.t >= nowMs ? 0 : 1, t: k.t, uri: k.uri }
}

function sortKey(e: VenueEvent, nowMs: number): CursorKey {
  return keyOf({ t: startInstantMs(e.startsAt), uri: e.uri }, nowMs)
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
    nextCursor: hasMore ? feedCursorOf(events[events.length - 1], nowMs) : null,
  }
}

// Score domain of the store's feed-order index. An undated event sorts last
// among the upcoming ones (t = +Infinity above), but a sorted-set score has
// to round-trip as a finite double through redis and its clients, so those
// events are indexed at a sentinel beyond any representable event time
// instead. Nothing real can collide with it, though the margin is narrower
// than it looks: the largest timestamp a JavaScript Date can hold is 8.64e15
// ms, only ~4% below MAX_SAFE_INTEGER. Strictly below is all the ordering
// needs, and it is pinned by a test — but this is not a sentinel with room to
// spare, so don't derive a second one by adding to it.
export const UNDATED_SCORE = Number.MAX_SAFE_INTEGER

export function feedScore(startsAt: string | undefined): number {
  const t = startInstantMs(startsAt)
  return t === Number.POSITIVE_INFINITY ? UNDATED_SCORE : t
}

// Inverse of feedScore: index scores come back as the sentinel, the sort
// works in the +Infinity domain. `>=` rather than `===` so a score written
// by an older build (or nudged by a float round trip) still reads as undated
// instead of sorting as a date 285,000 years from now.
export function feedScoreToT(score: number): number {
  return score >= UNDATED_SCORE ? Number.POSITIVE_INFINITY : score
}

// The cursor that addresses a feed position — what a page hands back so the
// next one resumes immediately after it. Taken from a sort key rather than an
// event on purpose: a page whose payloads vanished between the index read and
// the hydration still has to hand back somewhere to resume from, or the
// infinite scroll stops with candidates still to come.
export function cursorOfFeedKey(key: FeedKey, nowMs: number): string {
  return encodeCursor({ nowMs, ...keyOf(key, nowMs) })
}

// The same position as a decoded cursor rather than a wire string, for a
// caller that resumes a walk from where the last one stopped without a
// round trip through encode/decode (see the store's streaming filter).
export function cursorKeyOf(key: FeedKey, nowMs: number): FeedCursor {
  return { nowMs, ...keyOf(key, nowMs) }
}

export function feedCursorOf(event: VenueEvent, nowMs: number): string {
  return encodeCursor({ nowMs, ...sortKey(event, nowMs) })
}

// Candidate sort keys in feed order with everything at or before `after`
// dropped — the keyset skip without the page bound, for a caller that pages
// through the remainder itself in windows (see the store's streaming filter).
export function orderFeedKeysAfter(
  keys: Array<FeedKey>,
  after: FeedCursor | null,
  nowMs: number,
): FeedKey[] {
  const sorted = keys.map((k) => keyOf(k, nowMs)).sort(compareKeys)
  const from = after ? sorted.findIndex((k) => compareKeys(k, after) > 0) : 0
  // -1 is a cursor past the last candidate: nothing remains, which is not the
  // same as starting from the top.
  if (from === -1) return []
  return sorted.slice(from).map((k) => ({ t: k.t, uri: k.uri }))
}

// Keyset slice over sort keys instead of events: order the candidates, skip
// everything at or before the cursor, and return the window so the caller
// fetches only those payloads. Same semantics as paginateEvents (which needs
// the events themselves, because it also *returns* them) — one more key than
// the page is inspected so `hasMore` costs no extra count.
export function sliceFeedKeys(
  keys: Array<FeedKey>,
  opts: { cursor?: string | null; limit?: number },
  nowMs: number,
): { keys: FeedKey[]; hasMore: boolean } {
  const limit = clampLimit(opts.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const rest = orderFeedKeysAfter(keys, decodeCursor(opts.cursor), nowMs)
  return { keys: rest.slice(0, limit), hasMore: rest.length > limit }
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

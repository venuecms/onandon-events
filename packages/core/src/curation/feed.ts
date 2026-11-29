import {
  atUri,
  DAY_MS,
  eventCollections,
  hasTimeOfDay,
  hasZoneDesignator,
  parseAtUri,
  refKey,
  refKeysOf,
  startInstantMs,
} from '../events/parse.ts'
import type { CardEvent } from '../events/types.ts'
import type { FeedEvent, FeedReason } from '@onandon/events-contracts'

export type { FeedEvent, FeedReason } from '@onandon/events-contracts'

// A bookmark's collection isn't recoverable from its subject, so each ingested
// collection gets a candidate.
export function savedCandidateUris(savedUris: Iterable<string>): string[] {
  const out = new Set<string>()
  for (const uri of savedUris) {
    const ref = parseAtUri(uri)
    if (!ref) continue
    for (const collection of eventCollections()) {
      out.add(atUri(ref.did, collection, ref.rkey))
    }
  }
  return [...out]
}

/** Non-string subjects are dropped: these come off someone else's PDS. */
export function recordSubjects(
  records: ReadonlyArray<{ value: Record<string, unknown> }>,
): string[] {
  return records.flatMap((rec) =>
    typeof rec.value.subject === 'string' ? [rec.value.subject] : [],
  )
}

// A superset known before any event is read, so the claim read rides the main
// gather; claimedForItems cuts it back.
export function claimCandidateDids(scope: {
  dids: readonly string[]
  uris: readonly string[]
}): string[] {
  const out = new Set(scope.dids)
  for (const uri of scope.uris) {
    const ref = parseAtUri(uri)
    if (ref) out.add(ref.did)
  }
  return [...out]
}

// Entries keep their `null` names: null means "no line of its own", not unclaimed.
export function claimedForItems(
  claimed: ReadonlyMap<string, string | null>,
  items: readonly FeedEvent[],
): Map<string, string | null> {
  const out = new Map<string, string | null>()
  for (const { event } of items) {
    const name = claimed.get(event.did)
    if (name !== undefined) out.set(event.did, name)
  }
  return out
}

export type FriendScope = {
  activityUris?: Iterable<string>
  // By publisher DID: a friend putting on a show lands before anyone RSVPs.
  publisherDids?: Iterable<string>
}

// Matched by (did, rkey), not uri. Saved wins ties.
export function composeFeed(
  events: CardEvent[],
  savedUris: Iterable<string>,
  followedDids: Iterable<string>,
  friends: FriendScope = {},
  // Only the friends leg needs it: a past event a friend was interested in is
  // not one the viewer chose, so it stays out of "Earlier".
  nowMs?: number,
): FeedEvent[] {
  const saved = refKeysOf(savedUris)
  const friendActivity = refKeysOf(friends.activityUris ?? [])
  const friendPublishers = new Set(friends.publisherDids ?? [])
  const followed = new Set(followedDids)
  // savedCandidateUris fans one bookmark across collection variants on purpose.
  const seen = new Set<string>()
  const picked: Array<FeedEvent & { startMs: number }> = []
  for (const event of events) {
    const reasons: FeedReason[] = []
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) continue
    if (saved.has(ref)) reasons.push('saved')
    if (followed.has(event.did)) reasons.push('following')
    if (
      (friendActivity.has(ref) || friendPublishers.has(event.did)) &&
      unfinished(event, nowMs)
    ) {
      reasons.push('friends')
    }
    if (reasons.length > 0) {
      seen.add(ref)
      picked.push({ event, reasons, startMs: startInstantMs(event.startsAt) })
    }
  }
  picked.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs
    const aSaved = a.reasons.includes('saved') ? 0 : 1
    const bSaved = b.reasons.includes('saved') ? 0 : 1
    return aSaved - bSaved
  })
  return picked.map(({ event, reasons }) => ({ event, reasons }))
}

// A window, not a cut at `now`: the client sections by local day, the store by
// instant. Two days covers the widest offsets and ZONELESS_GRACE_MS.
export const UPCOMING_FEED_WINDOW_MS = 2 * DAY_MS

// Undated events are upcoming. Unexported: asked bare, it misses the friends exemption.
function withinUpcomingWindow(event: CardEvent, nowMs: number): boolean {
  return startInstantMs(event.startsAt) >= nowMs - UPCOMING_FEED_WINDOW_MS
}

// Friend items stay while `unfinished` admits them, so a show a friend is at
// right now can't vanish at the window's edge.
export function keepInUpcomingFeed(item: FeedEvent, nowMs: number): boolean {
  return (
    withinUpcomingWindow(item.event, nowMs) || item.reasons.includes('friends')
  )
}

// Across pages, where the per-page dedupe cannot see both rows.
export function dedupeFeedEvents(items: FeedEvent[]): FeedEvent[] {
  const seen = new Set<string>()
  return items.filter(({ event }) => {
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) return false
    seen.add(ref)
    return true
  })
}

// Most records have no endsAt; without this an 8pm show drops out at 8:01.
const NO_END_GRACE_MS = DAY_MS

// Date-only or zoneless values can shift by up to a day and a half.
const ZONELESS_GRACE_MS = 2 * DAY_MS

function zoneless(value: string | undefined): boolean {
  if (value === undefined) return false
  return !hasTimeOfDay(value) || !hasZoneDesignator(value)
}

// Not eventTimeMs, whose createdAt fallback would read an undated event as past.
// No `nowMs` means no opinion.
export function unfinished(
  event: CardEvent,
  nowMs: number | undefined,
): boolean {
  if (nowMs === undefined) return true
  const ends = event.endsAt === undefined ? NaN : Date.parse(event.endsAt)
  const end = Number.isFinite(ends) ? ends : null
  const start = startInstantMs(event.startsAt)
  if (!Number.isFinite(start)) {
    // A date-only end judged at UTC midnight would finish hours early in a western zone.
    if (end === null) return true
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // A real duration is the authority. Strictly later: an all-day event written
  // day→same day parses both to midnight and would end before it began.
  if (end !== null && end > start) {
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // An end before the start is garbage, not an early finish.
  return (
    start + (zoneless(event.startsAt) ? ZONELESS_GRACE_MS : NO_END_GRACE_MS) >=
    nowMs
  )
}

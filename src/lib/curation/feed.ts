import type { Translator } from '#/lib/i18n/translate'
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
} from '#/lib/events/parse'
import type { CardEvent } from '#/lib/events/types'
import { tagKey } from '#/lib/onboarding/first-run'

export type FeedReason = 'saved' | 'following' | 'friends'

export type FeedEvent = {
  event: CardEvent
  reasons: FeedReason[]
}

// composeFeed matches bookmarks by (did, rkey) and the collection is not
// recoverable from a subject alone, so each ingested collection gets a
// candidate. Bounded by eventCollections(): a bookmark of an event indexed
// under a collection this deployment no longer ingests resolves to no
// candidate. The alternative, a per-repo read per bookmark, would pull whole
// histories.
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

// Every publisher composeFeed can pick out of a scope, known before an event is
// read, so the presence read for the verified ticks can ride the main gather. A
// superset, not the exact set — callers cut it back with claimedForItems.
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

// Cut back to the publishers actually on the feed. Entries keep their `null`
// names — venueLine reads null as "no line of its own", not "never claimed".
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

// How many tags the For You rail shows, and how many more each "show more" adds.
export const RAIL_TOPIC_PAGE = 100

// The first `count`, plus any active filter beyond them, so the way out of a
// filter never hides behind "show more".
export function visibleTopics(
  tags: readonly string[],
  count: number,
  activeTags: readonly string[],
): string[] {
  const active = new Set(activeTags.map(tagKey))
  return [
    ...tags.slice(0, count),
    ...tags.slice(count).filter((tag) => active.has(tagKey(tag))),
  ]
}

// Two legs of one reason, because to a viewer "Friends" on a card means the
// same thing either way: this is here because of someone you follow.
export type FriendScope = {
  // Bounded by the activity page, so this leg reaches as far back as the log does.
  activityUris?: Iterable<string>
  // On atproto an event is published by a person as often as by a venue, so a
  // friend putting on a show lands in the feed before anyone has RSVPed. By
  // publisher DID, so it needs no (did, rkey) matching.
  publisherDids?: Iterable<string>
}

// Saved bookmarks and friend activity are both matched by (did, rkey), so one
// written under another collection variant of the same record still counts.
// Saved wins ties, so a chosen event never hides below one the feed picked.
export function composeFeed(
  events: CardEvent[],
  savedUris: Iterable<string>,
  followedDids: Iterable<string>,
  friends: FriendScope = {},
  // Now, for the friends leg, which is the only one that needs it. A past event
  // the viewer saved, or one a venue they follow put on, belongs under
  // "Earlier" because they chose it; a friend's "interested" on a show three
  // days gone is not something they picked.
  nowMs?: number,
): FeedEvent[] {
  const saved = refKeysOf(savedUris)
  const friendActivity = refKeysOf(friends.activityUris ?? [])
  const friendPublishers = new Set(friends.publisherDids ?? [])
  const followed = new Set(followedDids)
  // By (did, rkey), the same guard composeSaved documents: savedCandidateUris
  // fans a bookmark across collection variants on purpose, so the candidates
  // come back as two events for one, and every reason here matches
  // collection-blind.
  const seen = new Set<string>()
  const picked: Array<FeedEvent & { startMs: number }> = []
  for (const event of events) {
    const reasons: FeedReason[] = []
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) continue
    if (saved.has(ref)) reasons.push('saved')
    if (followed.has(event.did)) reasons.push('following')
    // One badge and one `unfinished` gate for both legs: a card the viewer did
    // not choose has no business in "Earlier" whichever leg put it there.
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

// How far back the landing payload reaches. A window rather than a clean cut at
// `now`, because the client sections by viewer-local calendar day where the
// store compares instants; two days covers the widest offsets and
// ZONELESS_GRACE_MS.
export const UPCOMING_FEED_WINDOW_MS = 2 * DAY_MS

// Whether an event belongs to the feed's upcoming half. Undated events do —
// startInstantMs reads them as +Infinity. Unexported on purpose: asked bare, it
// would miss the friends exemption below.
function withinUpcomingWindow(event: CardEvent, nowMs: number): boolean {
  return startInstantMs(event.startsAt) >= nowMs - UPCOMING_FEED_WINDOW_MS
}

// The friend legs have no counterpart in the Earlier walk on purpose, so a
// friends item stays as long as composeFeed's own `unfinished` gate admits it,
// and a show a friend is at right now cannot vanish at the window's edge.
export function keepInUpcomingFeed(item: FeedEvent, nowMs: number): boolean {
  return (
    withinUpcomingWindow(item.event, nowMs) || item.reasons.includes('friends')
  )
}

// The cross-page half of composeEarlierFeed's dedupe: one record's two rows can
// land on either side of a page boundary, where the per-page dedupe cannot see
// them both. Order keeps the first appearance.
export function dedupeFeedEvents(items: FeedEvent[]): FeedEvent[] {
  const seen = new Set<string>()
  return items.filter(({ event }) => {
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) return false
    seen.add(ref)
    return true
  })
}

// Most records carry no endsAt, so "has it finished" is inferred from the start
// — by calendar day, since groupByWhen only files a *past day* under "Earlier".
// Without this an 8pm show would drop out of the feed at 8:01.
const NO_END_GRACE_MS = DAY_MS

// A date-only value names a day, and a timed value with no zone resolves
// against the *server's*. Either way the instant moves by up to a day and a
// half, so the allowance covers the whole range rather than guessing a zone.
const ZONELESS_GRACE_MS = 2 * DAY_MS

// Both shapes are read off the string in parse.ts, which the RSS feed's date
// line reads too — it needs to tell the two apart where this does not.
function zoneless(value: string | undefined): boolean {
  if (value === undefined) return false
  return !hasTimeOfDay(value) || !hasZoneDesignator(value)
}

// Deliberately not eventTimeMs, whose createdAt fallback would read an undated
// event as having happened when it was published. No `nowMs` means no opinion.
// Exported for the RSS feed, which asks it of every item: day bucketing cannot
// answer it, since it reads the start alone and files a festival running to the
// end of the month under "Earlier" on its second day.
export function unfinished(
  event: CardEvent,
  nowMs: number | undefined,
): boolean {
  if (nowMs === undefined) return true
  const ends = event.endsAt === undefined ? NaN : Date.parse(event.endsAt)
  const end = Number.isFinite(ends) ? ends : null
  // +Infinity when the record has no parseable start.
  const start = startInstantMs(event.startsAt)
  if (!Number.isFinite(start)) {
    // Undated: nothing says it is over unless it carries an end, which is then
    // the only date there is to go on. A date-only end names a day, and judging
    // it at that day's UTC midnight finishes an event hours early in a western
    // zone.
    if (end === null) return true
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // An end that says the event lasts some time is the authority, and the no-end
  // grace does not apply to it: a 19:00–22:00 show said when it was over.
  // Strictly later than the start, because the equal case is not a duration: an
  // all-day event written `'2026-10-10'`→`'2026-10-10'` parses both halves to
  // the same midnight, and trusting that would finish it before its own day
  // began. An end that doesn't pin its own zone gets the allowance too.
  if (end !== null && end > start) {
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // An end written *before* the start happens and is garbage rather than an
  // early finish, so it must not drop a show that hasn't started.
  return (
    start + (zoneless(event.startsAt) ? ZONELESS_GRACE_MS : NO_END_GRACE_MS) >=
    nowMs
  )
}

// A healthy feed says nothing: the filter bar already says what is being shown.
// The copy says "some of" rather than inventorying what survived: the legs fail
// independently, so a line claiming the feed is down to saved events and
// followed venues can be contradicted by friend-badged cards right under it.
// Here rather than only in the activity column, which is `hidden lg:block`: a
// viewer on a phone never sees its degraded panel.
export function feedScopeNote(
  t: Translator,
  friendsDegraded: boolean,
): string | null {
  return friendsDegraded ? t('home.friendsDegraded') : null
}

// Off the same flag as the note above: promising that friends' events "show up
// here too" under a line that just said friend activity couldn't be loaded
// retracts itself.
export function feedEmptyHint(t: Translator, friendsDegraded: boolean): string {
  return friendsDegraded ? '' : t('home.friendsHint')
}

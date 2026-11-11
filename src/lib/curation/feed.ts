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

// The store URIs a set of bookmark subjects could be indexed under, so the feed can
// point-read exactly its own candidates instead of scanning the index. composeFeed
// matches bookmarks by (did, rkey) and the collection is not recoverable from a
// subject alone, so each ingested collection gets a candidate. Subjects that are not
// record references contribute nothing, exactly as they match nothing in composeFeed.
//
// Bounded by eventCollections(), which is the one behavioural difference from the
// whole-index scan this replaced: a bookmark of an event indexed under a collection
// this deployment no longer ingests resolves to no candidate. That needs
// JETSTREAM_COLLECTIONS to have been narrowed after ingestion, and such events age
// out within the ingest horizon anyway. The alternative, a per-repo read for every
// unresolved bookmark, would pull an aggregator's entire history on every load.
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

// Every publisher composeFeed can pick out of a feed scope, known before a single
// event is read (VEN-1069). The three reasons bound the set exactly: `following`
// admits only events whose did is in the follow list, and `saved`/`friends` match
// events by the (did, rkey) of a subject uri — whose did *is* the publisher's. So the
// presence read for the verified ticks can ride the main gather instead of
// serializing one more store round trip after the events land. A superset, not the
// exact set — a followed venue with nothing on contributes no card — so callers cut
// it back with claimedForItems.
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

// The superset read above, cut back to the publishers actually on the feed, so the
// payload carries exactly the map it did when the read waited for the composition.
// Entries keep their `null` names — venueLine reads null as "no line of its own, so
// no tick" rather than "never claimed".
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

// The tags the rail draws: the first `count`, plus any active filter beyond them,
// so the way out of a filter never hides behind "show more".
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

// What the people the viewer follows on Bluesky contribute. Two legs of one
// reason, because to a viewer "Friends" on a card means the same thing either
// way: this is here because of someone you follow.
export type FriendScope = {
  // The events friends acted on, as the activity uris resolveScopedActivity
  // reported them. Bounded by the activity page, so this leg reaches as far
  // back as the activity log does, no further.
  activityUris?: Iterable<string>
  // The accounts the viewer follows, whose own events count (VEN-1086). On
  // atproto an event is published by a person as often as by a venue, so a
  // friend putting on a show lands in the feed before anyone has RSVPed.
  //
  // By publisher DID, so it needs no (did, rkey) matching: a record's did is
  // its publisher under every collection variant.
  publisherDids?: Iterable<string>
}

// Your feed = events the viewer saved ∪ events from venues they follow ∪ events
// from the friends they follow on Bluesky — ones they are going to (VEN-1017) or
// putting on themselves (VEN-1086) — intersected with what the store actually
// has. Saved bookmarks and friend activity are both matched by (did, rkey), so one
// written under another collection variant of the same record still counts. One
// card per event, not per uri: see the dedupe below. Ordering follows the index
// route — ascending start instant with undated events last, saved winning ties so
// an explicitly chosen event never hides below one the feed picked for the viewer.
export function composeFeed(
  events: CardEvent[],
  savedUris: Iterable<string>,
  followedDids: Iterable<string>,
  friends: FriendScope = {},
  // Now, for the one reason that needs it. An event already over still sits in the
  // store and still has activity against it, and whenSections files it under
  // "Earlier" — the right home for a past event the viewer *saved*, or one a venue
  // they follow put on, because those two legs are things the viewer chose. This one
  // is not: neither a friend's "interested" on a show three days gone nor a gig they
  // played last week is something the viewer picked or can act on.
  nowMs?: number,
): FeedEvent[] {
  const saved = refKeysOf(savedUris)
  const friendActivity = refKeysOf(friends.activityUris ?? [])
  const friendPublishers = new Set(friends.publisherDids ?? [])
  const followed = new Set(followedDids)
  // By (did, rkey), the same guard composeSaved documents: the store can hold one
  // record under two collection variants, and savedCandidateUris fans a bookmark out
  // across all of them deliberately, so the candidate set comes back as two events
  // for one event. Every reason here matches collection-blind, so without this the
  // feed shows the same event twice, with identical badges.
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

// How far back the landing payload reaches (VEN-1103): fetchForYou's feed half
// carries only events that started inside this window (or haven't started), and
// everything older is the paginated Earlier read's to serve. A window rather
// than a clean cut at `now`, because the client sections by *viewer-local*
// calendar day where the store compares instants: an event from earlier today —
// or late yesterday as a west-of-UTC viewer reads it — still belongs beside the
// upcoming sections, and the widest timezone offsets plus a zoneless start's
// ambiguity (ZONELESS_GRACE_MS) both fit inside two days. The overlap renders
// exactly once: the upcoming half drops the past-day bucket and the Earlier half
// renders nothing else (see the index route).
export const UPCOMING_FEED_WINDOW_MS = 2 * DAY_MS

// Whether an event belongs to the feed's upcoming half. Undated events do —
// startInstantMs reads them as +Infinity, the same verdict that files them under
// the Upcoming section rather than a past day. Unexported on purpose: asked
// bare, it would miss the friends exemption below — keepInUpcomingFeed is the
// question callers have.
function withinUpcomingWindow(event: CardEvent, nowMs: number): boolean {
  return startInstantMs(event.startsAt) >= nowMs - UPCOMING_FEED_WINDOW_MS
}

// Whether the landing payload's feed keeps this composed item (VEN-1103). The
// saved and following legs hand everything older than the window to the
// paginated Earlier read, whose scope re-reads exactly those two legs. The
// friend legs have no counterpart in that walk on purpose — a past event sits
// there because the viewer chose it, where the friend items are the feed's own
// picks — so a friends item stays as long as composeFeed's own `unfinished`
// gate admits it, and a show a friend is at right now cannot vanish at the
// window's edge.
export function keepInUpcomingFeed(item: FeedEvent, nowMs: number): boolean {
  return (
    withinUpcomingWindow(item.event, nowMs) || item.reasons.includes('friends')
  )
}

// The cross-page half of composeEarlierFeed's dedupe: savedCandidateUris fans a
// bookmark out across collection variants on purpose, so one record's two rows
// can land on either side of a page boundary, where the per-page dedupe cannot
// see them both. Order keeps the first appearance, like composeEarlierFeed.
export function dedupeFeedEvents(items: FeedEvent[]): FeedEvent[] {
  const seen = new Set<string>()
  return items.filter(({ event }) => {
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) return false
    seen.add(ref)
    return true
  })
}

// Most records carry no endsAt, so "has it finished" has to be inferred from the
// start — and a day is the unit the rest of the app answers in, since groupByWhen
// buckets by calendar day and only files a *past day* under "Earlier". Without this
// an 8pm show would drop out of the feed at 8:01, while it was happening.
const NO_END_GRACE_MS = DAY_MS

// What a record's date is worth when it doesn't say where it is. Two shapes reach
// this: a date-only value, which names a day rather than a moment; and a timed value
// with no Z and no offset, which Date.parse resolves against the *server's* zone.
// Either way the instant it denotes moves by up to a day and a half depending on the
// venue, and nothing here knows which.
//
// So the allowance covers the whole range rather than guessing a zone: two days,
// which only ever errs toward leaving a card up a little long. It also absorbs the
// iCal convention where an event "on the 10th" is written as ending on the 11th.
const ZONELESS_GRACE_MS = 2 * DAY_MS

// Whether a date leaves its own instant open to interpretation: a day with no time
// at all, or a time that doesn't say which zone it is in. Both shapes are read off
// the string in parse.ts, which the RSS feed's date line reads too — it needs to tell
// the two apart where this does not.
function zoneless(value: string | undefined): boolean {
  if (value === undefined) return false
  return !hasTimeOfDay(value) || !hasZoneDesignator(value)
}

// Has this event not finished yet, as far as its own record says?
//
// Deliberately not eventTimeMs, whose createdAt fallback would read an undated event
// as having happened when it was published and age it out. No `nowMs` means no
// opinion: the caller didn't bring a clock, so nothing is filtered, which keeps
// composeFeed's other two legs pure.
//
// Exported for the RSS feed, which asks it of every item rather than of one leg: a
// subscription is of what is still to come, and this is the app's one answer to "is
// it over". Day bucketing cannot answer it, because it reads the start alone and
// files a festival that runs to the end of the month under "Earlier" on its second
// day.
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
    // Undated: nothing says it is over, so it isn't — unless it carries an end, which
    // is then the only date there is to go on. Allowed for the same way as everywhere
    // else here: a date-only end names a day, and judging it at that day's UTC
    // midnight finishes an event hours before it does in a western zone.
    if (end === null) return true
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // An end that says the event lasts some time is the authority, and the grace does
  // not apply to it: a 19:00–22:00 show said when it was over, and extending it by a
  // day would keep the card up until the following evening.
  //
  // Strictly later than the start, because the equal case is not a duration: an
  // all-day event written `'2026-10-10'`→`'2026-10-10'` parses both halves to the
  // same midnight, and trusting that would finish it before its own day began.
  //
  // An end that doesn't pin its own zone gets the allowance too: a festival ending
  // `'2026-10-12'` reads as over at Oct 12 00:00Z here, which is still the evening of
  // the 11th on the US west coast.
  if (end !== null && end > start) {
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // Nothing usable to end on — no endsAt, the same instant as the start, or one
  // written *before* it, which happens and is garbage rather than an early finish, so
  // it must not drop a show that hasn't started. Infer from the start, allowing for a
  // start that doesn't pin its zone either.
  return (
    start + (zoneless(event.startsAt) ? ZONELESS_GRACE_MS : NO_END_GRACE_MS) >=
    nowMs
  )
}

// What the feed admits to when it is missing part of itself. A healthy feed says
// nothing: the filter bar above it already says what is being shown.
//
// Either friend leg can fail by itself — both are third-party appview calls,
// where the other two legs are the viewer's own PDS records — and when one
// does, the events it sourced drop out. The copy says "some of" rather than
// inventorying what survived: the legs fail independently, so a line claiming
// the feed is down to saved events and followed venues can be contradicted by
// friend-badged cards right under it.
//
// Here rather than only in the activity column, because that column is `hidden
// lg:block`: a viewer on a phone never sees its degraded panel.
export function feedScopeNote(
  t: Translator,
  friendsDegraded: boolean,
): string | null {
  return friendsDegraded ? t('home.friendsDegraded') : null
}

// How to fill an empty feed. Off the same flag as the note above, and for the reason
// that flag exists: promising that friends' events "show up here too" under a line
// that just said friend activity couldn't be loaded retracts itself, and below `lg`
// those two sentences are the entire page.
export function feedEmptyHint(t: Translator, friendsDegraded: boolean): string {
  return friendsDegraded ? '' : t('home.friendsHint')
}

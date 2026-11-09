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

// The store URIs a set of bookmark subjects could be indexed under, so the
// feed can point-read exactly its own candidates instead of scanning the
// index. composeFeed matches bookmarks by (did, rkey) and the collection is
// not recoverable from a subject alone, so each ingested collection gets a
// candidate — the same fan-out lookupEvent uses for a single event. Subjects
// that are not record references (another app's bookmarks) contribute
// nothing, exactly as they match nothing in composeFeed.
//
// Bounded by eventCollections(), which is the one behavioural difference from
// the whole-index scan this replaced: a bookmark of an event indexed under a
// collection this deployment no longer ingests resolves to no candidate, where
// the scan still matched it by (did, rkey). That needs JETSTREAM_COLLECTIONS
// to have been narrowed after ingestion, and such events stop being refreshed
// and age out of the store within the ingest horizon anyway — so the window is
// narrow and closing. The alternative, a per-repo read for every unresolved
// bookmark, would pull an aggregator's entire history on every load for a
// bookmark of a since-deleted event.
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

// Every publisher composeFeed can pick out of a feed scope, known before a
// single event is read (VEN-1069). The three reasons bound the set exactly:
// `following` admits only events whose did is in the follow list, and
// `saved`/`friends` match events by the (did, rkey) of a subject uri — whose
// did *is* the publisher's. So the scope the candidate reads are already made
// from names every publisher a composed item can have, and the presence read
// for the verified ticks can ride the main gather instead of serializing one
// more store round trip after the events land. A superset, not the exact set
// — a followed venue with nothing on contributes no card — so callers cut it
// back with claimedForItems.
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

// The superset read above, cut back to the publishers actually on the feed,
// so the payload carries exactly the map it did when the read waited for the
// composition. Entries keep their `null` names — a url or description alone
// is a valid claim, and venueLine reads null as "no line of its own, so no
// tick" rather than "never claimed".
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

// Your feed = events the viewer saved ∪ events from venues they follow ∪
// events the friends they follow on Bluesky are going to (VEN-1017),
// intersected with what the store actually has. Saved bookmarks and friend
// activity are both matched by (did, rkey) — the identity the app addresses
// events by — so one written under another collection variant of the same
// record still counts, and uris that are not record references never match.
// One card per event, not per uri: see the dedupe below. Ordering follows the
// index route: ascending start instant with undated events last, saved winning
// ties so an explicitly chosen event never hides below one the feed picked for
// the viewer.
export function composeFeed(
  events: CardEvent[],
  savedUris: Iterable<string>,
  followedDids: Iterable<string>,
  // The events friends acted on, as the activity uris resolveScopedActivity
  // reported them. Empty for a signed-out viewer, and bounded by the activity
  // page rather than by the viewer's whole follow graph: this reason reaches
  // as far back as the activity log does, no further.
  //
  friendUris: Iterable<string> = [],
  // Now, for the one reason that needs it. An event already over still sits
  // in the store (the ingest horizon keeps a month of them) and still has
  // activity against it, and whenSections files it under "Earlier" — which is
  // the right home for a past event the viewer *saved*, or one a venue they
  // follow put on. Those two legs are things the viewer chose. This one is
  // not: a friend's "interested" on a show three days gone would put a card
  // in their feed that they neither picked nor can act on.
  nowMs?: number,
): FeedEvent[] {
  const saved = refKeysOf(savedUris)
  const friends = refKeysOf(friendUris)
  const followed = new Set(followedDids)
  // By (did, rkey), the same guard composeSaved documents: the store can hold
  // one record under two collection variants, and savedCandidateUris fans a
  // bookmark out across all of them deliberately, so the candidate set comes
  // back as two events with different URIs for one event. dedupeByUri upstream
  // cannot see that, and every reason here matches collection-blind — so
  // without this the feed shows the same event twice, with identical badges.
  const seen = new Set<string>()
  const picked: Array<FeedEvent & { startMs: number }> = []
  for (const event of events) {
    const reasons: FeedReason[] = []
    const ref = refKey(event.did, event.rkey)
    if (seen.has(ref)) continue
    if (saved.has(ref)) reasons.push('saved')
    if (followed.has(event.did)) reasons.push('following')
    if (friends.has(ref) && unfinished(event, nowMs)) reasons.push('friends')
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

// Most records carry no endsAt, so "has it finished" has to be inferred from
// the start — and a day is the unit the rest of the app answers in, since
// groupByWhen buckets by calendar day and only files a *past day* under
// "Earlier". Without this an 8pm show would drop out of the feed at 8:01,
// while it was happening.
const NO_END_GRACE_MS = DAY_MS

// What a record's date is worth when it doesn't say where it is. Two shapes
// reach this: a date-only value, which is how an all-day event is written and
// which names a day rather than a moment; and a timed value with no Z and no
// offset, which Date.parse resolves against the *server's* zone. Either way
// the instant it denotes moves by up to a day and a half depending on the
// venue, and nothing here knows which — whenSections does the zone-aware
// bucketing, later and on the client.
//
// So the allowance covers the whole range rather than guessing a zone: two
// days, which only ever errs toward leaving a card up a little long. It also
// absorbs the other thing a date-only end can mean — the iCal convention
// where an event "on the 10th" is written as ending on the 11th.
const ZONELESS_GRACE_MS = 2 * DAY_MS

// Whether a date leaves its own instant open to interpretation (see above):
// a day with no time at all, or a time that doesn't say which zone it is in.
// Both shapes are read off the string in parse.ts, which the RSS feed's date
// line reads too — it needs to tell the two apart where this does not.
function zoneless(value: string | undefined): boolean {
  if (value === undefined) return false
  return !hasTimeOfDay(value) || !hasZoneDesignator(value)
}

// Has this event not finished yet, as far as its own record says?
//
// Deliberately not eventTimeMs, whose createdAt fallback would read an
// undated event as having happened when it was published and age it out.
//
// No `nowMs` means no opinion: the caller didn't bring a clock, so nothing is
// filtered. That keeps composeFeed's other two legs pure, and a caller that
// forgets the argument gets the old behaviour rather than an empty feed.
//
// Exported for the RSS feed, which asks it of every item rather than of one
// leg: a subscription is of what is still to come, and this is the app's one
// answer to "is it over" — including the grace a record that doesn't pin its
// own zone has earned. Day bucketing (groupByWhen, and so upcomingEvents)
// cannot answer it, because it reads the start alone and files a festival
// that runs to the end of the month under "Earlier" on its second day.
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
    // Undated: nothing says it is over, so it isn't — unless it carries an
    // end, which is then the only date there is to go on. (Without that an
    // endsAt in the past with no startsAt would read as upcoming forever.)
    // Allowed for the same way as everywhere else here: a date-only end names
    // a day, and judging it at that day's UTC midnight finishes an event
    // hours before it does in a western zone.
    if (end === null) return true
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // An end that says the event lasts some time is the authority, and the
  // grace does not apply to it: a 19:00–22:00 show said when it was over, and
  // extending it by a day would keep the card up until the following evening.
  //
  // Strictly later than the start, because the equal case is not a duration:
  // an all-day event written `'2026-10-10'`→`'2026-10-10'` parses both halves
  // to the same midnight, and trusting that would finish it before its own
  // day began. Same for an endsAt copied from the startsAt.
  //
  // An end that doesn't pin its own zone gets the allowance too, which is the
  // other half of the same bug: a festival ending `'2026-10-12'` reads as over
  // at Oct 12 00:00Z here, which is still the evening of the 11th on the US
  // west coast — a day and a half before it actually finishes.
  if (end !== null && end > start) {
    return end + (zoneless(event.endsAt) ? ZONELESS_GRACE_MS : 0) >= nowMs
  }
  // Nothing usable to end on — no endsAt, the same instant as the start, or
  // one written *before* it (which happens, and is garbage rather than an
  // early finish, so it must not drop a show that hasn't started;
  // latestEventMs refuses the same way). Infer from the start, allowing for a
  // start that doesn't pin its zone either.
  return (
    start + (zoneless(event.startsAt) ? ZONELESS_GRACE_MS : NO_END_GRACE_MS) >=
    nowMs
  )
}

// What the feed admits to when it is missing part of itself. A healthy feed
// says nothing: the filter bar above it already says what is being shown.
//
// Friend activity is the one leg of it that can fail by itself — the Bluesky
// follow walk is a third-party appview call, and the other two legs are the
// viewer's own PDS records — and when it does, every friend-sourced event
// drops out. Taking the whole feed down for that would be wrong: saved
// events and followed venues are still there and still correct. But leaving
// the line above claiming friend activity would be a feed quietly narrowed
// and presented as healthy, which is the failure VEN-869 refused for the
// activity column.
//
// Here rather than only in that column, because the column is `hidden
// lg:block`: a viewer on a phone never sees its degraded panel, so this line
// is the only place the narrowing is visible to them at all.
export function feedScopeNote(friendsDegraded: boolean): string | null {
  return friendsDegraded
    ? 'Events you saved and venues you follow. Friend activity couldn’t be loaded right now.'
    : null
}

// How to fill an empty feed. Off the same flag as the note above, and for the
// reason that flag exists: promising that friends' events "show up here too"
// under a line that just said friend activity couldn't be loaded retracts
// itself, and below `lg` those two sentences are the entire page.
export function feedEmptyHint(friendsDegraded: boolean): string {
  return friendsDegraded
    ? ''
    : ' — events your Bluesky friends are going to show up here too'
}

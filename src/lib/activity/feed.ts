import { atUri, parseAtUri, refKey, refKeysOf } from '#/lib/events/parse'
import { POST_COLLECTION } from '#/lib/posts/types'
import { MAX_NAMES } from './display'
import type { PostStats } from '#/lib/posts/appview'
import type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityKind,
} from './types'
import type { CardEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// One page of the feed, in cards — cut AFTER scoping (see
// resolveScopedActivity) so a network-wide burst can't starve a follower's
// page, and by cards rather than entries since VEN-1017 grouped them (see
// cutActivityPage). Small enough to hydrate in one MGET, and doubling as the
// point at which the page stops opening new cards to spare the appview
// profile lookups.
export const ACTIVITY_LIMIT = 80

// The viewer's follow graph, as the activity feed scopes by it (VEN-869):
// an entry stays when its event's publisher is a venue the viewer follows
// here, or its actor is someone they follow on Bluesky. The resolution
// seam (resolveScopedActivity) adds the viewer to actorDids — they follow
// themself — and signed-out viewers never reach this filter at all.
export type ActivityScope = {
  venueDids: ReadonlySet<string>
  actorDids: ReadonlySet<string>
}

// The feed shows what people are doing — going, interested, posting
// (VEN-869): a signed-in viewer's page narrows to their follow graph.
export function scopeActivity(
  entries: ActivityEntry[],
  scope: ActivityScope,
): ActivityEntry[] {
  return entries.filter((e) => {
    if (scope.actorDids.has(e.actor)) return true
    const ref = parseAtUri(e.uri)
    return ref !== null && scope.venueDids.has(ref.did)
  })
}

// Hoisted so the account scope below is not a new Set per call.
const NO_ACTORS: ReadonlySet<string> = new Set()

// The event page's activity column (VEN-1037): what people are doing around
// one account's events, network-wide. Scoped by the event's publisher and
// never by the actor — the account posting about someone else's event is
// activity about *that* event — so this is scopeActivity with the account as
// the only venue and nobody in the actor leg: one definition of "does this
// entry's event belong to this publisher", not a second copy to drift. No
// follow walk feeds it, whoever is looking. (The payload built *from* it is
// still per viewer — it carries their saved stars — which is why
// venueActivityQuery keys on both.)
export function scopeActivityToAccount(
  entries: ActivityEntry[],
  did: string,
): ActivityEntry[] {
  return scopeActivity(entries, {
    venueDids: new Set([did]),
    actorDids: NO_ACTORS,
  })
}

// Which family a kind belongs to decides what a card is: rsvp kinds share
// one card per event, while posts get a card each, so an actor's post never
// swallows their RSVP or vice versa. A Record so the compiler forces every
// new kind to pick a family here.
const ACTIVITY_FAMILY: Record<ActivityKind, 'rsvp' | 'post'> = {
  going: 'rsvp',
  interested: 'rsvp',
  posted: 'post',
}

// Which card an entry belongs to — and, because it is unique per card, the
// React key the column renders it under. One function so the grouping and
// the rendering cannot drift into two answers.
//
// RSVPs collapse per event however many people are in them (VEN-1017): one
// card lists everyone going or interested, where a card each repeated the
// same quoted event and the same save star down the column. Posts stay per
// (event, actor) — each post carries its own words and its own like/repost
// row — and an actor's second post about one event replaces their first.
//
// Keyed by the event's (did, rkey), not its uri: the store can hold one
// record under two collection variants, so two entries naming the same event
// under different collections are one card — exactly as composeSaved refuses
// to show that event twice. An unparseable uri keeps itself as its own key,
// which costs nothing: joinActivity drops it anyway, since no stored event
// answers to it.
export function activitySubject(entry: ActivityEntry): string {
  const ref = parseAtUri(entry.uri)
  const event = ref ? refKey(ref.did, ref.rkey) : entry.uri
  return ACTIVITY_FAMILY[entry.kind] === 'rsvp'
    ? `rsvp ${event}`
    : `post ${event} ${entry.actor}`
}

// One page of entries, cut so the column gets `cards` cards rather than
// `cards` entries. Grouping made the difference matter: an event the viewer's
// whole follow graph is going to used to fill a page with itself, and after
// VEN-1017 that is one card — so a cut counting entries answers a burst with
// a near-empty column, which is the starvation scope.ts cuts after scoping to
// avoid.
//
// Cards are the only budget here, and every entry belonging to an admitted
// card is admitted however many there are. That is affordable because an
// entry costs nothing by itself: loadSocialActivity already holds the whole
// log in memory, these are hydrated by a point read per distinct *event*, and
// counting the people on a card is arithmetic. What a page actually spends is
// appview profile lookups and payload bytes, and neither is bounded here —
// see activityActorDids, which bounds the names a page resolves, and
// CARD_NAME_SLOTS, which bounds what joinActivity attaches. Separating those
// is what lets a card hold 400 RSVPs, report all 400, and still resolve only a
// few profiles.
//
// Strictly more than the entry slice this replaced, never less: the first
// `cards` entries can't exhaust a card budget they can only spend one at a
// time, so everything the old cut kept is here, plus the entries behind it
// that only add people to those cards.
//
// `continue`, not `break`: an entry past the budget can still belong to a
// card already open, and dropping it would not shorten that card's list —
// it would make the card *understate* it.
export function cutActivityPage(
  entries: ActivityEntry[],
  cards: number,
): ActivityEntry[] {
  const open = new Set<string>()
  const out: ActivityEntry[] = []
  for (const entry of entries) {
    const subject = activitySubject(entry)
    if (!open.has(subject)) {
      if (open.size === cards) continue
      open.add(subject)
    }
    out.push(entry)
  }
  return out
}

// How many of a card's people it carries resolved identities for. A card shows
// at most MAX_NAMES faces and counts the rest, so it needs only enough to fill
// that — with one spare for a DID the appview couldn't resolve, which has no
// face to show and would otherwise cost the card one.
//
// This is the cap on what a card *attaches*, not on what it *counts*: the
// total comes off every entry, so "400 going…" is exact while only a few
// profiles were ever fetched or serialized. Without it, one
// popular event would pull hundreds of ActorProfiles — description and avatar
// included — through the appview and into the landing page's HTML to show
// two faces.
export const CARD_NAME_SLOTS = MAX_NAMES + 1

// Where a kind's line sits on a grouped card. Fixed rather than taken from
// the log, so the stronger signal always leads and the order can't flip with
// whoever RSVPed most recently.
const KIND_RANK: Record<ActivityKind, number> = {
  going: 0,
  interested: 1,
  posted: 2,
}

// One card as the page will render it, before any of it is hydrated: which
// people are on which line, and which of them get a name.
//
// This exists so there is exactly one answer to "who gets a slot". The join
// and the profile fetch both need it, and they run at different times —
// profiles are resolved in parallel with the store read, before the join has
// an event to attach anything to — so the rule used to be written twice and
// held together by a test. Now it is computed twice from one function, which
// is cheap (a walk over a log already in memory) and cannot disagree.
type PlannedLine = { kind: ActivityKind; dids: string[]; total: number }
type PlannedCard = {
  subject: string
  entry: ActivityEntry
  lines: PlannedLine[]
}

// Whose names a card should spend its slots on first, when it has more
// people than slots.
export type ActivityNamePriority = {
  // The viewer, ahead of everyone: before grouping their own RSVP was a card
  // with their own name on it, and a card that drops them into "and 4
  // others" has lost the one person it can be sure the viewer cares about.
  // Ahead of friends and not merely among them, because a card with four
  // friends on it would otherwise push the viewer out of the last slot.
  viewerDid?: string
  // The viewer's Bluesky follows among this page's actors
  // (ScopedActivity.friendDids).
  //
  // Known gap, and it is upstream rather than here: that set is resolved only
  // for actors the venue leg didn't already admit, so on an event published
  // by a followed venue it is empty — exactly the card where strangers and
  // friends mix, and so exactly where this ordering would earn the most.
  // Widening it means asking getRelationships about every actor in the log on
  // every signed-in page view, which is the appview budget VEN-869 spent the
  // serialization in resolveScopedActivity to avoid; feed.test.ts pins the
  // gap, and reversing that trade is its own change.
  friendDids?: ReadonlySet<string>
}

// Group a page's entries into cards and hand out each card's name slots.
//
// An actor appears once per card, under the newest kind they hold, and lines
// sit in KIND_RANK order. Both of those are the log's own order; the slot
// allocation is not, and the two ways it departs from recency are the point:
//
//  - Priority first (see ActivityNamePriority). Allocating purely by recency
//    lets five strangers who RSVPed after the viewer — or after someone they
//    follow — push that name into "and 3 others", on a feature built to
//    surface it.
//  - Every line that has people gets a slot before any line gets a second.
//    The budget is per card because the cost is, but spending it in entry
//    order let four RSVPs take all four slots and leave the interested line
//    rendering "Someone" for an actor whose name was there to print —
//    indistinguishable from an appview failure.
export function planActivityCards(
  entries: ActivityEntry[],
  priority: ActivityNamePriority = {},
): PlannedCard[] {
  type Draft = {
    subject: string
    entry: ActivityEntry
    seen: Set<string>
    byKind: Map<ActivityKind, string[]>
  }
  const drafts = new Map<string, Draft>()
  const order: Draft[] = []
  for (const entry of entries) {
    const subject = activitySubject(entry)
    let draft = drafts.get(subject)
    if (draft === undefined) {
      draft = { subject, entry, seen: new Set(), byKind: new Map() }
      drafts.set(subject, draft)
      order.push(draft)
    }
    if (draft.seen.has(entry.actor)) continue
    draft.seen.add(entry.actor)
    const kind = draft.byKind.get(entry.kind)
    if (kind === undefined) draft.byKind.set(entry.kind, [entry.actor])
    else kind.push(entry.actor)
  }
  return order.map((draft) => {
    const kinds = [...draft.byKind.entries()].sort(
      ([a], [b]) => KIND_RANK[a] - KIND_RANK[b],
    )
    // The viewer, then friends, then everyone else, keeping log order within
    // each group — so the names a card prints lead with the people the viewer
    // knows, and a stranger's later RSVP can't displace them.
    const rank = (did: string): number => {
      if (did === priority.viewerDid) return 0
      return priority.friendDids?.has(did) ? 1 : 2
    }
    const ranked = kinds.map(([kind, dids]) => ({
      kind,
      total: dids.length,
      ordered: [0, 1, 2].flatMap((r) => dids.filter((d) => rank(d) === r)),
    }))
    const slots = shareSlots(
      ranked.map((line) => line.ordered),
      rank,
    )
    return {
      subject: draft.subject,
      entry: draft.entry,
      lines: ranked.map((line, i) => ({
        kind: line.kind,
        total: line.total,
        dids: line.ordered.slice(0, slots[i]),
      })),
    }
  })
}

// How many names each line of a card gets, out of CARD_NAME_SLOTS. Takes the
// lines' people already ordered best-first, and the ranking that ordered them.
//
// Two rules, in this order:
//
//  1. Every line with people gets one. A line left with none renders
//     "Someone is interested in:" over an actor whose name was in hand, which
//     reads as an appview failure rather than as a budget.
//  2. The rest go to the best-ranked person still unnamed, *across* lines.
//     Splitting the remainder by line position instead let four strangers on
//     the going line take slots ahead of three friends on the interested one
//     — counting a friend rather than naming them, on a card whose whole
//     purpose is to name them.
//
// No per-line cap beyond the budget, so a single-line card keeps the whole
// thing — including the spare past MAX_NAMES that covers a DID the appview
// can't resolve.
function shareSlots(
  lines: string[][],
  rank: (did: string) => number,
): number[] {
  const given = lines.map(() => 0)
  let left = CARD_NAME_SLOTS
  for (let i = 0; i < lines.length && left > 0; i += 1) {
    if (lines[i].length > 0) {
      given[i] += 1
      left -= 1
    }
  }
  while (left > 0) {
    // The line whose next person is the best one left. Earlier lines win
    // ties, so the order is stable and `going` leads at equal rank.
    let best = -1
    for (let i = 0; i < lines.length; i += 1) {
      // By length, not by an undefined check: index access isn't typed as
      // optional here, so comparing the element to undefined reads as dead
      // code to the compiler while still being the real bound.
      if (given[i] >= lines[i].length) continue
      const next = rank(lines[i][given[i]])
      if (best === -1 || next < rank(lines[best][given[best]])) best = i
    }
    if (best === -1) break
    given[best] += 1
    left -= 1
  }
  return given
}

// Hydrate log entries against the store's events, grouped into cards.
// Entries whose event is missing are dropped. Entries arrive newest-first
// from loadSocialActivity, so a card lands at the position of its newest
// entry, and within a card an actor is listed once under the newest kind
// they hold — a going→interested flip is one name on one line, never two
// rows with two independent save stars. Posted entries additionally pick up
// their quoting post's appview stats when the caller resolved them.
export function joinActivity(
  entries: ActivityEntry[],
  events: CardEvent[],
  { savedUris, priority, actorProfiles, postStats }: JoinActivityParts,
): ActivityItem[] {
  // Events by (did, rkey), the identity the card is keyed on — not by uri.
  // A card groups entries naming either collection variant of one record, so
  // an exact-uri lookup would keep the entries naming the variant the store
  // holds and drop the rest *out of the same card*: its total would come up
  // short, and the slots activityActorDids spent on the dropped actors would
  // leave the card attaching someone nobody fetched a name for. First wins,
  // matching composeFeed's dedupe, so which variant a card shows is stable.
  const byRef = new Map<string, CardEvent>()
  for (const event of events) {
    const ref = refKey(event.did, event.rkey)
    if (!byRef.has(ref)) byRef.set(ref, event)
  }
  // The save star matches by (did, rkey), like the card identity above and
  // like composeFeed: a bookmark written against one collection variant of a
  // record still addresses the event the card is about, and comparing uris
  // would render an empty star over a saved event — whose next click would
  // then un-save it.
  const savedKeys = refKeysOf(savedUris)
  const items: ActivityItem[] = []
  for (const card of planActivityCards(entries, priority)) {
    const uriRef = parseAtUri(card.entry.uri)
    const event = uriRef
      ? byRef.get(refKey(uriRef.did, uriRef.rkey))
      : undefined
    if (!event) continue
    const ref = entryPostRef(card.entry)
    items.push({
      entry: card.entry,
      event,
      saved: savedKeys.has(refKey(event.did, event.rkey)),
      lines: card.lines.map((line) => ({
        kind: line.kind,
        total: line.total,
        // Only the people this card can print, and only as many as it will:
        // an actor whose DID the appview didn't resolve has no name to show,
        // so attaching them would serialize a row that only ever joins the
        // count — which `total` already covers. The slot
        // allocation asks about one more than MAX_NAMES precisely so an
        // unresolved DID costs the card nothing here; past that the extra is
        // bytes nobody reads.
        actors: line.dids
          .map((did) => ({
            did,
            profile: cardProfile(actorProfiles?.get(did)),
          }))
          .filter((actor): actor is ActivityActor => actor.profile !== null)
          .slice(0, MAX_NAMES),
      })),
      ...(ref ? { post: { ...ref, ...(postStats?.get(ref.uri) ?? {}) } } : {}),
    })
  }
  return items
}

// Everything the join needs besides the entries and the events it hydrates
// them against. An object because there are four of them and three are
// optional — `friendDids` in particular is easy to drop silently in a
// positional list, and dropping it demotes the viewer's friends out of the
// names their cards print.
export type JoinActivityParts = {
  savedUris: ReadonlySet<string>
  // Whose names a crowded card spends its slots on. Must match what
  // activityActorDids was given, or a card attaches an actor nobody fetched a
  // name for — one value passed to both, never two.
  priority?: ActivityNamePriority
  actorProfiles?: ReadonlyMap<string, ActorProfile>
  postStats?: ReadonlyMap<string, PostStats>
}

// The fields a card prints off a resolved profile, dropping the description
// (see ActivityActorProfile). Null stays null — an actor the
// appview couldn't resolve — and so does a profile that carries neither field,
// since there is no name in it to print either way.
function cardProfile(
  profile: ActorProfile | undefined,
): ActivityActorProfile | null {
  if (profile === undefined) return null
  const name: ActivityActorProfile = {}
  if (profile.handle !== undefined) name.handle = profile.handle
  if (profile.displayName !== undefined) name.displayName = profile.displayName
  if (profile.avatar !== undefined) name.avatar = profile.avatar
  // A profile that resolved with neither — an avatar only, say — carries no
  // name to print, so it is the same thing as unresolved. Returning `{}` would
  // put a third state on ActivityActor.profile that reads as "resolved" to
  // anything checking the field for truthiness.
  return name.handle === undefined && name.displayName === undefined
    ? null
    : name
}

// The events a page of activity says the viewer's friends acted on, as the
// uris the log recorded them under — what the For You feed adds to saved
// events and followed venues (VEN-1017). Deduped, because several friends
// going to one event is one feed card.
//
// Every activity kind counts, not RSVPs alone: a friend posting about an
// event is them bringing it to the viewer's attention, which is the same
// reason to put it in the feed. The caller supplies the friends
// (ScopedActivity.friendDids), which never includes the viewer — their own
// RSVP is not friend activity.
export function friendActivityUris(
  entries: ActivityEntry[],
  friendDids: Iterable<string>,
): string[] {
  const friends = new Set(friendDids)
  const uris = new Set<string>()
  for (const entry of entries) {
    if (friends.has(entry.actor)) uris.add(entry.uri)
  }
  return [...uris]
}

// The actor DIDs a page of entries needs resolved, batched into getProfiles
// round trips of 25.
//
// Not every actor on the page: only the first CARD_NAME_SLOTS distinct actors
// of each card, which is everything joinActivity will attach and everything a
// phrase can print. Since VEN-1017 a card holds all its RSVPs — that is what
// makes its count exact — so asking about all of them would let one popular
// event spend the page's entire appview budget to show two faces.
//
// `max` is a hard ceiling behind that, and it is deliberately the product of
// the two caps — a full page of full cards — so it cannot bind: a page that
// ran out of budget mid-column would render its later cards nameless, where
// before grouping every row named its actor. It exists to bound the worst
// case explicitly, and to keep bounding it if one of those two constants is
// ever raised without the other.
//
// So the real worst case is a page of 80 four-actor cards: 320 profiles, 13
// getProfiles requests — which is the number fetchActorProfiles' pool width
// is sized against, two rounds rather than thirteen simultaneous sockets.
// Typical is far below it, because a typical card has one or two people; the
// ceiling is the shape of the bound, not the usual bill.
//
// A card that does fall past it keeps its exact total and renders as "7
// people are going to:": actorList prefers the names it has and counts the
// rest, so an unresolved actor degrades a phrase instead of breaking it.
// Walked in card order either way, so the names a viewer reads first are the
// ones that resolve.
export function activityActorDids(
  entries: ActivityEntry[],
  priority: ActivityNamePriority = {},
  max: number = ACTIVITY_LIMIT * CARD_NAME_SLOTS,
): string[] {
  const out = new Set<string>()
  for (const card of planActivityCards(entries, priority)) {
    for (const line of card.lines) {
      for (const did of line.dids) {
        if (out.size >= max) return [...out]
        out.add(did)
      }
    }
  }
  return [...out]
}

// The single site deciding "this entry has a quoting post": the join and
// the getPosts batch must agree, or an item's stats would be fetched but
// never attached (or vice versa).
function entryPostRef(
  entry: ActivityEntry,
): { uri: string; did: string; rkey: string } | null {
  if (entry.kind !== 'posted' || !entry.rkey) return null
  return {
    uri: atUri(entry.actor, POST_COLLECTION, entry.rkey),
    did: entry.actor,
    rkey: entry.rkey,
  }
}

// The post uris a page of entries needs counted, batched into getPosts round
// trips alongside the profile resolution.
//
// One per post card, not one per posted entry: a card is an actor's newest
// post about an event, and since cutActivityPage stopped cutting by entry a
// page can hold their superseded ones too — asking about those would spend
// appview requests on stats no card renders. The newest wins, as it does in
// joinActivity, because entries arrive newest-first.
export function activityPostUris(entries: ActivityEntry[]): string[] {
  const uris = new Set<string>()
  const cards = new Set<string>()
  for (const e of entries) {
    const ref = entryPostRef(e)
    if (!ref) continue
    const subject = activitySubject(e)
    if (cards.has(subject)) continue
    cards.add(subject)
    uris.add(ref.uri)
  }
  return [...uris]
}

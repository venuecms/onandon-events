import { parseAtUri, refKey } from '#/lib/events/parse'
import { MAX_NAMES } from './display'
import type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityKind,
} from './types'
import type { CardEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// Cut AFTER scoping, so a network-wide burst can't starve a follower's page, and
// by cards rather than entries, since the RSVPs for one event group into one.
export const ACTIVITY_LIMIT = 80

// An entry stays when its event's publisher is a venue the viewer follows here,
// or its actor is someone they follow on Bluesky.
export type ActivityScope = {
  venueDids: ReadonlySet<string>
  actorDids: ReadonlySet<string>
}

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

// rsvp kinds share one card per event, while posts get a card each, so an actor's
// post never swallows their RSVP. A Record, so a new kind has to pick a family.
const ACTIVITY_FAMILY: Record<ActivityKind, 'rsvp' | 'post'> = {
  going: 'rsvp',
  interested: 'rsvp',
  posted: 'post',
}

// Also the React key the column renders a card under, so the grouping and the
// rendering cannot drift into two answers.
// RSVPs collapse per event however many people are in them; posts stay per
// (event, actor), and an actor's second post about one event replaces the first.
// Keyed by the event's (did, rkey), not its uri: the store can hold one record
// under two collection variants, and those are one card.
export function activitySubject(entry: ActivityEntry): string {
  const ref = parseAtUri(entry.uri)
  const event = ref ? refKey(ref.did, ref.rkey) : entry.uri
  return ACTIVITY_FAMILY[entry.kind] === 'rsvp'
    ? `rsvp ${event}`
    : `post ${event} ${entry.actor}`
}

// Cut so the column gets `cards` cards rather than `cards` entries: an event the
// viewer's whole follow graph is going to is one card, so counting entries would
// answer a burst with a near-empty column.
// Cards are the only budget, and every entry belonging to an admitted card is
// admitted however many there are. What a page actually spends is appview profile
// lookups and payload bytes — see activityActorDids and CARD_NAME_SLOTS.
// `continue`, not `break`: an entry past the budget can still belong to a card
// already open, and dropping it would make that card understate its list.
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

// A card shows at most MAX_NAMES faces and counts the rest, plus one spare for a
// DID the appview couldn't resolve, which has no face to show.
// This caps what a card *attaches*, not what it counts: without it one popular
// event would pull hundreds of ActorProfiles into the HTML to show two faces.
export const CARD_NAME_SLOTS = MAX_NAMES + 1

// Fixed rather than taken from the log, so the stronger signal always leads and
// the order can't flip with whoever RSVPed most recently.
const KIND_RANK: Record<ActivityKind, number> = {
  going: 0,
  interested: 1,
  posted: 2,
}

// One answer to "who gets a slot": the join and the profile fetch both need it
// and run at different times, so the rule used to be written twice.
type PlannedLine = { kind: ActivityKind; dids: string[]; total: number }
type PlannedCard = {
  subject: string
  entry: ActivityEntry
  lines: PlannedLine[]
}

export type ActivityNamePriority = {
  // The viewer, ahead of friends and not merely among them, or four friends would
  // push them out of the last slot.
  viewerDid?: string
  // Neither source is complete: a friend who only ever RSVPs at a followed venue is
  // still missing, and ranks as a stranger for name slots.
  friendDids?: ReadonlySet<string>
}

// An actor appears once per card, under the newest kind they hold, and lines sit
// in KIND_RANK order. The slots depart from recency twice, and both are the
// point: priority first, and every line with people gets one before any gets two.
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
    // The viewer, then friends, then everyone else, keeping log order within each
    // group, so a stranger's later RSVP can't displace the people the viewer knows.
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

// Every line with people gets one slot, or it renders "Someone is interested in:"
// over an actor whose name was in hand. The rest go to the best-ranked person
// still unnamed, *across* lines, and a single-line card keeps the whole budget.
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
    // Earlier lines win ties, so the order is stable and `going` leads at equal rank.
    let best = -1
    for (let i = 0; i < lines.length; i += 1) {
      // By length, not by an undefined check: index access isn't typed as optional
      // here, so comparing the element to undefined reads as dead code to the compiler.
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

// Entries arrive newest-first, so a card lands at the position of its newest
// entry, and an actor is listed once under the newest kind they hold.
export function joinActivity(
  entries: ActivityEntry[],
  events: CardEvent[],
  { priority, actorProfiles }: JoinActivityParts,
): ActivityItem[] {
  // By (did, rkey), not by uri: a card groups entries naming either collection
  // variant of one record, so an exact-uri lookup would drop the rest out of the
  // same card. First wins, matching composeFeed's dedupe.
  const byRef = new Map<string, CardEvent>()
  for (const event of events) {
    const ref = refKey(event.did, event.rkey)
    if (!byRef.has(ref)) byRef.set(ref, event)
  }
  const items: ActivityItem[] = []
  for (const card of planActivityCards(entries, priority)) {
    const uriRef = parseAtUri(card.entry.uri)
    const event = uriRef
      ? byRef.get(refKey(uriRef.did, uriRef.rkey))
      : undefined
    if (!event) continue
    items.push({
      entry: card.entry,
      event,
      lines: card.lines.map((line) => ({
        kind: line.kind,
        total: line.total,
        // An actor whose DID the appview didn't resolve has no name to show, so attaching
        // them would serialize a row that only ever joins the count.
        actors: line.dids
          .map((did) => ({
            did,
            profile: cardProfile(actorProfiles?.get(did)),
          }))
          .filter((actor): actor is ActivityActor => actor.profile !== null)
          .slice(0, MAX_NAMES),
      })),
    })
  }
  return items
}

// An object rather than a positional list, because `priority` is easy to drop
// silently in one — and dropping it demotes the viewer's friends.
export type JoinActivityParts = {
  // Must match what activityActorDids was given, or a card attaches an actor nobody
  // fetched a name for.
  priority?: ActivityNamePriority
  actorProfiles?: ReadonlyMap<string, ActorProfile>
}

// Null stays null — an actor the appview couldn't resolve — and so does a profile
// that carries neither field, since there is no name in it to print.
function cardProfile(
  profile: ActorProfile | undefined,
): ActivityActorProfile | null {
  if (profile === undefined) return null
  const name: ActivityActorProfile = {}
  if (profile.handle !== undefined) name.handle = profile.handle
  if (profile.displayName !== undefined) name.displayName = profile.displayName
  if (profile.avatar !== undefined) name.avatar = profile.avatar
  // A profile with neither carries no name to print, so it is the same thing as
  // unresolved. `{}` would read as "resolved" to anything checking for truthiness.
  return name.handle === undefined && name.displayName === undefined
    ? null
    : name
}

// Deduped, because several friends going to one event is one feed card.
// Every activity kind counts, not RSVPs alone: a friend posting about an event is
// them bringing it to the viewer's attention. The friends never include the
// viewer.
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

// Only the first CARD_NAME_SLOTS distinct actors of each card, which is
// everything joinActivity will attach: a card holds all its RSVPs, so asking
// about every one would spend the page's whole appview budget on one event.
// `max` is a hard ceiling behind that, deliberately the product of the two caps
// so it cannot bind — a page that ran out mid-column would render its later cards
// nameless. The worst case is 400 profiles in 16 getProfiles requests.
// A card that does fall past it keeps its exact total: actorList prefers the
// names it has and counts the rest. Walked in card order either way.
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

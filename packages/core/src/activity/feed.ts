import { parseAtUri, refKey } from '../events/parse.ts'
import { MAX_NAMES } from './types.ts'
import type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityKind,
} from './types.ts'
import type { CardEvent } from '../events/types.ts'
import type { ActorProfile } from '../venues/types.ts'

// In cards, cut after scoping, so a network-wide burst can't starve a page.
export const ACTIVITY_LIMIT = 80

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

// A Record, so a new kind has to pick a family.
const ACTIVITY_FAMILY: Record<ActivityKind, 'rsvp' | 'post'> = {
  going: 'rsvp',
  interested: 'rsvp',
  posted: 'post',
}

// Also the column's React key. Keyed by (did, rkey), not uri: one record can be
// stored under two collection variants.
export function activitySubject(entry: ActivityEntry): string {
  const ref = parseAtUri(entry.uri)
  const event = ref ? refKey(ref.did, ref.rkey) : entry.uri
  return ACTIVITY_FAMILY[entry.kind] === 'rsvp'
    ? `rsvp ${event}`
    : `post ${event} ${entry.actor}`
}

// Counts cards, not entries. `continue`, not `break`: a later entry can still
// belong to a card already open.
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

// Plus one spare for an unresolved DID. Caps what a card attaches, not what it counts.
export const CARD_NAME_SLOTS = MAX_NAMES + 1

// Fixed, so the order can't flip with whoever RSVPed most recently.
const KIND_RANK: Record<ActivityKind, number> = {
  going: 0,
  interested: 1,
  posted: 2,
}

type PlannedLine = { kind: ActivityKind; dids: string[]; total: number }
type PlannedCard = {
  subject: string
  entry: ActivityEntry
  lines: PlannedLine[]
}

export type ActivityNamePriority = {
  // Ahead of friends, or four friends would push the viewer out of the last slot.
  viewerDid?: string
  friendDids?: ReadonlySet<string>
}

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

// Every line with people gets one slot first, or it renders "Someone" over a
// name in hand. The rest go to the best-ranked unnamed person across lines.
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
    let best = -1
    for (let i = 0; i < lines.length; i += 1) {
      // By length: index access isn't typed optional, so an undefined check reads as dead code.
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

export function joinActivity(
  entries: ActivityEntry[],
  events: CardEvent[],
  { priority, actorProfiles }: JoinActivityParts,
): ActivityItem[] {
  // By (did, rkey), not uri: one record may be stored under two collection variants.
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

// An object, because a dropped positional `priority` silently demotes friends.
export type JoinActivityParts = {
  // Must match what activityActorDids was given.
  priority?: ActivityNamePriority
  actorProfiles?: ReadonlyMap<string, ActorProfile>
}

function cardProfile(
  profile: ActorProfile | undefined,
): ActivityActorProfile | null {
  if (profile === undefined) return null
  const name: ActivityActorProfile = {}
  if (profile.handle !== undefined) name.handle = profile.handle
  if (profile.displayName !== undefined) name.displayName = profile.displayName
  if (profile.avatar !== undefined) name.avatar = profile.avatar
  // `{}` would read as resolved to a truthiness check.
  return name.handle === undefined && name.displayName === undefined
    ? null
    : name
}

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

// Only the actors joinActivity will attach, or one popular event spends the
// page's whole appview budget.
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

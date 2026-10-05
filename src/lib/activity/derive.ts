import { eventStatusNote } from '#/lib/display'
import { isObject } from '#/lib/utils'
import {
  ACTIVITY_CATEGORY,
  ACTIVITY_KINDS,
  EVENT_ACTIVITY_KINDS,
  RSVP_ACTIVITY_KINDS,
} from './types'
import type { ActivityEntry, ActivityKind } from './types'
import type { RsvpStatus } from '#/lib/rsvp/types'
import type { VenueEvent } from '#/lib/events/types'

// eventStatusNote owns the lexicon status-tail parse (and stays quiet for
// the default scheduled state, which can never be cancelled/sold-out).
// Normalize its note to letters only so `sold-out` / `sold_out` / `soldout`
// all match.
function statusTail(status: string | undefined): string {
  const note = eventStatusNote(status)
  return note ? note.toLowerCase().replace(/[^a-z]/g, '') : ''
}

export function isCancelledStatus(status: string | undefined): boolean {
  return statusTail(status) === 'cancelled'
}

export function isSoldOutStatus(status: string | undefined): boolean {
  return statusTail(status) === 'soldout'
}

// Classify what an upsert means for the activity feed. Returns null when the
// write changes nothing a viewer would care about — the common case, since
// backfill re-walks re-upsert every record it sees.
export function deriveActivity(
  prev: VenueEvent | null | undefined,
  next: VenueEvent,
  nowMs: number,
): ActivityEntry | null {
  if (!prev) {
    // Order adds by the record's own createdAt, clamped to now so a record
    // claiming a future timestamp can't pin itself to the top of the feed.
    // An unparseable createdAt scores as epoch — it ages straight out
    // instead of letting a backfill flood of garbage timestamps bury the
    // feed in fake "just added" items.
    const created = Date.parse(next.createdAt)
    const atMs = Number.isFinite(created) ? Math.min(created, nowMs) : 0
    return { kind: 'added', uri: next.uri, at: new Date(atMs).toISOString() }
  }
  // Change detection trusts the cid both ingest paths always supply
  // (jetstream commits and listRecords rows carry one). A cid-less side is
  // a legacy stored payload mid-transition: stay quiet rather than
  // re-announce it on every re-walk — its next real change writes a cid.
  if (!prev.cid || !next.cid || prev.cid === next.cid) return null
  const at = new Date(nowMs).toISOString()
  // Status *transitions* get the specific phrase; an already-cancelled
  // event whose record changes again is just an update.
  if (!isCancelledStatus(prev.status) && isCancelledStatus(next.status)) {
    return { kind: 'cancelled', uri: next.uri, at }
  }
  if (!isSoldOutStatus(prev.status) && isSoldOutStatus(next.status)) {
    return { kind: 'soldout', uri: next.uri, at }
  }
  return { kind: 'updated', uri: next.uri, at }
}

// Classify an RSVP record for the activity log. Only going/interested are
// news; notgoing (and anything else) returns null and the store removes any
// members the actor previously held for the event. Ordered like 'added': by
// the record's own createdAt, clamped to now so a claimed future timestamp
// can't pin the feed, with an unparseable createdAt scoring as epoch so it
// ages straight out.
export function deriveRsvpActivity(
  status: RsvpStatus,
  uri: string,
  actor: string,
  createdAt: string,
  nowMs: number,
): ActivityEntry | null {
  if (status !== 'going' && status !== 'interested') return null
  const created = Date.parse(createdAt)
  const atMs = Number.isFinite(created) ? Math.min(created, nowMs) : 0
  return { kind: status, uri, actor, at: new Date(atMs).toISOString() }
}

// Posts carry prose; the member (and so the feed item) keeps a bounded
// snippet, not an unbounded payload, in the capacity-counted log.
export const POST_TEXT_MAX = 300

// Classify a post quoting an indexed event for the activity log. Ordered
// like 'added': by the record's own createdAt, clamped to now so a claimed
// future timestamp can't pin the feed, with an unparseable createdAt
// scoring as epoch so it ages straight out.
export function derivePostActivity(
  uri: string,
  actor: string,
  rkey: string,
  text: string,
  createdAt: string,
  nowMs: number,
): ActivityEntry {
  const created = Date.parse(createdAt)
  const atMs = Number.isFinite(created) ? Math.min(created, nowMs) : 0
  // Slice by code points, not UTF-16 units: a cut surrogate pair would
  // round-trip through redis as U+FFFD and never compare equal to the
  // member recomputed here, churning a remove+add on every replay re-fire.
  const snippet = [...text.trim()].slice(0, POST_TEXT_MAX).join('')
  return {
    kind: 'posted',
    uri,
    actor,
    rkey,
    at: new Date(atMs).toISOString(),
    ...(snippet ? { text: snippet } : {}),
  }
}

export function activityScore(entry: ActivityEntry): number {
  const t = Date.parse(entry.at)
  return Number.isFinite(t) ? t : 0
}

// The zset member deliberately excludes the timestamp — the score carries
// it. Identical (kind, uri[, actor]) tuples then collapse via ZADD's
// re-score, so a venue that edits one event across seven sweeps yields one
// 'updated' entry at the newest time, not seven feed items. This also
// bounds the cost of jetstream replays re-applying historical record
// versions over newer indexed state: each re-fired transition re-scores its
// one member (old news may resurface near the top after a cold replay, but
// never multiplies). Social members carry the actor, so two people RSVPing
// one event are two entries. Posted members additionally carry the quoting
// post's rkey and snippet — two posts by one actor about one event are two
// members, and the post delete path removes the exact member its upsert
// stored (via the post ref) rather than enumerating variants here.
export function activityMember(entry: ActivityEntry): string {
  if (!entry.actor) return JSON.stringify({ kind: entry.kind, uri: entry.uri })
  return JSON.stringify({
    kind: entry.kind,
    uri: entry.uri,
    actor: entry.actor,
    ...(entry.rkey ? { rkey: entry.rkey } : {}),
    ...(entry.text ? { text: entry.text } : {}),
  })
}

// Every member one RSVP record could hold for one event — the removal set
// for a status change, deletion, or retargeting. Deliberately only the
// RSVP-derived kinds: an RSVP change must never clear an actor's other
// social items (a future post or invite) about the same event. An actor
// has at most one live RSVP record per event, so clearing both kinds
// before re-adding the current one keeps a going→interested flip a move,
// not a duplicate.
export function rsvpMembersFor(actor: string, uri: string): string[] {
  return RSVP_ACTIVITY_KINDS.map((kind) => JSON.stringify({ kind, uri, actor }))
}

// Every actor-less member an event could have in the event log — the
// removal set for event deletion/eviction. Only possible because members
// are timestamp-free. Social members carry unenumerable actors; the
// removal paths find those with membersForUris over the (bounded) social
// log instead.
export function activityMembersForUri(uri: string): string[] {
  return EVENT_ACTIVITY_KINDS.map((kind) => JSON.stringify({ kind, uri }))
}

// Every posted member one actor holds for one event, regardless of rkey
// or snippet — the removal set enforcing one live posted item per (actor,
// event) at write time. The feed reader dedups to one item per (actor,
// event) anyway, so extra members would only consume capacity (and a
// post-spamming actor could evict everyone else's entries). Members embed
// prose, so unlike rsvpMembersFor this filters the (bounded) log instead
// of enumerating.
export function postedMembersFor(
  members: readonly string[],
  actor: string,
  uri: string,
): string[] {
  const out: string[] = []
  for (const raw of members) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!isObject(parsed)) continue
      if (parsed.kind !== 'posted') continue
      if (parsed.actor === actor && parsed.uri === uri) out.push(raw)
    } catch {
      // skip
    }
  }
  return out
}

// Filter raw log members down to those about the given events, regardless
// of kind or actor — the scan-side complement to activityMembersForUri for
// members that can't be enumerated. Unparseable members don't match (the
// read path drops them anyway).
export function membersForUris(
  members: readonly string[],
  uris: ReadonlySet<string>,
): string[] {
  const out: string[] = []
  for (const raw of members) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!isObject(parsed)) continue
      if (typeof parsed.uri === 'string' && uris.has(parsed.uri)) out.push(raw)
    } catch {
      // skip
    }
  }
  return out
}

// Inverse of activityMember + score; anything unparseable (hand edits,
// schema drift) is dropped rather than crashing the feed. A social kind
// without its actor is schema drift too — there is nobody to phrase the
// item about — and a posted member without its rkey likewise: the rkey is
// what the social action row acts on.
export function parseActivityEntry(
  raw: string,
  scoreMs: number,
): ActivityEntry | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { kind, uri, actor, rkey, text } = parsed as Record<string, unknown>
    if (typeof uri !== 'string' || !uri) return null
    if (
      typeof kind !== 'string' ||
      !(ACTIVITY_KINDS as readonly string[]).includes(kind)
    ) {
      return null
    }
    const known = kind as ActivityKind
    const atMs = Number.isFinite(scoreMs) ? scoreMs : 0
    const at = new Date(atMs).toISOString()
    if (ACTIVITY_CATEGORY[known] === 'social') {
      if (typeof actor !== 'string' || !actor) return null
      // rkey/text are restored for any social kind that carries them (the
      // member encoder is field-generic), but only 'posted' requires the
      // rkey — it is what the social action row acts on.
      if (known === 'posted' && (typeof rkey !== 'string' || !rkey)) {
        return null
      }
      return {
        kind: known,
        uri,
        at,
        actor,
        ...(typeof rkey === 'string' && rkey ? { rkey } : {}),
        ...(typeof text === 'string' && text ? { text } : {}),
      }
    }
    return { kind: known, uri, at }
  } catch {
    return null
  }
}

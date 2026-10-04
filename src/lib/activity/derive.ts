import { eventStatusNote } from '#/lib/display'
import { ACTIVITY_KINDS } from './types'
import type { ActivityEntry, ActivityKind } from './types'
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

export function activityScore(entry: ActivityEntry): number {
  const t = Date.parse(entry.at)
  return Number.isFinite(t) ? t : 0
}

// The zset member deliberately excludes the timestamp — the score carries
// it. Identical (kind, uri) pairs then collapse via ZADD's re-score, so a
// venue that edits one event across seven sweeps yields one 'updated'
// entry at the newest time, not seven feed items. This also bounds the
// cost of jetstream replays re-applying historical record versions over
// newer indexed state: each re-fired transition re-scores its one member
// (old news may resurface near the top after a cold replay, but never
// multiplies).
export function activityMember(entry: ActivityEntry): string {
  return JSON.stringify({ kind: entry.kind, uri: entry.uri })
}

// Every member an event could have in the log — the removal set for event
// deletion/eviction. Only possible because members are timestamp-free.
export function activityMembersForUri(uri: string): string[] {
  return ACTIVITY_KINDS.map((kind) => JSON.stringify({ kind, uri }))
}

// Inverse of activityMember + score; anything unparseable (hand edits,
// schema drift) is dropped rather than crashing the feed.
export function parseActivityEntry(
  raw: string,
  scoreMs: number,
): ActivityEntry | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { kind, uri } = parsed as Record<string, unknown>
    if (typeof uri !== 'string' || !uri) return null
    if (
      typeof kind !== 'string' ||
      !(ACTIVITY_KINDS as readonly string[]).includes(kind)
    ) {
      return null
    }
    const atMs = Number.isFinite(scoreMs) ? scoreMs : 0
    return { kind: kind as ActivityKind, uri, at: new Date(atMs).toISOString() }
  } catch {
    return null
  }
}

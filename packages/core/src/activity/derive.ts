import { isObject } from '../utils.ts'
import { ACTIVITY_KINDS, RSVP_ACTIVITY_KINDS } from './types.ts'
import type { ActivityEntry, ActivityKind } from './types.ts'
import type { RsvpStatus } from '../rsvp/types.ts'

// Only going/interested are news. Scored by createdAt clamped to now; an
// unparseable one scores as epoch so it ages straight out.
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

// Bounded: the snippet lives in the capacity-counted log.
export const POST_TEXT_MAX = 300

// Scored like the RSVP kinds.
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
  // By code points: a cut surrogate pair round-trips through redis as U+FFFD
  // and churns a remove+add on every replay.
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

// No timestamp in the member (the score carries it), so a replayed transition
// re-scores its one member instead of multiplying.
export function activityMember(entry: ActivityEntry): string {
  return JSON.stringify({
    kind: entry.kind,
    uri: entry.uri,
    actor: entry.actor,
    ...(entry.rkey ? { rkey: entry.rkey } : {}),
    ...(entry.text ? { text: entry.text } : {}),
  })
}

// Only the RSVP kinds: an RSVP change must never clear the actor's post about
// the same event.
export function rsvpMembersFor(actor: string, uri: string): string[] {
  return RSVP_ACTIVITY_KINDS.map((kind) => JSON.stringify({ kind, uri, actor }))
}

// Filters rather than enumerates, since posted members embed prose. Enforces
// one live posted item per (actor, event) so a spammer can't evict the log.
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

// The removal set for an event leaving the store.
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

// Drops anything unparseable or drifted rather than crashing the feed.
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
    if (typeof actor !== 'string' || !actor) return null
    // Only 'posted' requires the rkey: the social action row acts on it.
    if (known === 'posted' && (typeof rkey !== 'string' || !rkey)) {
      return null
    }
    const atMs = Number.isFinite(scoreMs) ? scoreMs : 0
    return {
      kind: known,
      uri,
      at: new Date(atMs).toISOString(),
      actor,
      ...(typeof rkey === 'string' && rkey ? { rkey } : {}),
      ...(typeof text === 'string' && text ? { text } : {}),
    }
  } catch {
    return null
  }
}

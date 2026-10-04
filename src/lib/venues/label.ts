import '@tanstack/react-start/server-only'
import { loadEventsByDid } from '#/lib/events/store'
import { fetchActorProfile } from './appview'
import { loadVenuePresence } from './presence'
import { sharedVenueName, venueTitle } from './profile'
import type { VenueEvent } from '#/lib/events/types'

// Collaborators, injectable so the resolution order is testable without an
// appview round trip or a populated store. Lives outside the serverFn module
// for the same VEN-841 reason as events/lookup.ts.
export type VenueLabelDeps = {
  fetchProfile?: typeof fetchActorProfile
  loadEvents?: (did: string) => Promise<VenueEvent[]>
  nowMs?: number
}

// Resolving a label costs an appview round trip plus a by-DID store read that
// pulls the whole order index out to narrow it by prefix — and the router
// preloads routes on hover (defaultPreload: 'intent', staleTime 0), so a feed
// hover sweep would fire one of each per card. A short per-process memo
// collapses that to one resolution per publisher, which is what a feed
// actually looks like: a few repos carrying most of the events. Nulls are
// memoised too, or an unlabelled DID would re-pay the lookup every hover.
//
// Staleness is bounded by the TTL and costs nothing: this is a display label,
// so a venue that renames itself is named the old way on event pages for a few
// minutes while its own page (which never reads this memo) updates at once.
const LABEL_TTL_MS = 5 * 60 * 1000
// Bounds the memo in a long-lived process. Publishers per process are few, so
// reaching this means something is walking DIDs rather than browsing — drop
// the lot and refill instead of tracking per-entry eviction order.
const LABEL_MEMO_MAX = 500
// globalThis-backed for the same reason as the store's memory map: dev module
// reloads must not silently hand out a second, divergent memo.
const memoKey = '__atoll_venue_label_memo__'

type MemoEntry = { label: string | null; atMs: number }

function memo(): Map<string, MemoEntry> {
  const g = globalThis as typeof globalThis &
    Record<string, Map<string, MemoEntry> | undefined>
  const existing = g[memoKey]
  if (existing) return existing
  const created = new Map<string, MemoEntry>()
  g[memoKey] = created
  return created
}

// The display label for a publishing repo, resolved exactly the way the venue
// page titles itself. Event pages need this because a repo may be an
// aggregator carrying many venues' events: labelling its link with the place
// *this* event names would point "Empty Bottle" at a page titled after the
// aggregator, so the label and its destination would describe different
// entities (VEN-844). Null when nothing but the DID identifies the repo — a
// bare identifier is not a label, so the caller supplies its own wording.
export async function loadVenueLabel(
  did: string,
  deps: VenueLabelDeps = {},
): Promise<string | null> {
  const nowMs = deps.nowMs ?? Date.now()
  const cache = memo()
  const hit = cache.get(did)
  if (hit && nowMs - hit.atMs < LABEL_TTL_MS) return hit.label
  const label = await resolveVenueLabel(did, deps)
  if (cache.size >= LABEL_MEMO_MAX) cache.clear()
  cache.set(did, { label, atMs: nowMs })
  return label
}

async function resolveVenueLabel(
  did: string,
  deps: VenueLabelDeps,
): Promise<string | null> {
  const fetchProfile = deps.fetchProfile ?? fetchActorProfile
  // Straight to the store rather than getEventsByDid: sharedVenueName reads
  // every event regardless of order, and callers resolve a label only once the
  // event they are labelling was found — which is what warms a cold store.
  const loadEvents = deps.loadEvents ?? loadEventsByDid
  const presence = await loadVenuePresence(did)
  // A claimed name outranks everything else in venueTitle, so it settles the
  // label without the appview round trip or the per-DID events haul.
  if (presence?.name) return presence.name
  const events = await loadEvents(did)
  // The same gate fetchVenuePage applies, for the same reason: a DID that
  // neither claimed a presence here nor published events we indexed is not a
  // venue this app knows, and answering for it would turn this into an open
  // appview profile-lookup proxy for arbitrary DIDs.
  if (!presence && events.length === 0) return null
  const profile = await fetchProfile(did)
  const title = venueTitle(did, presence, profile, sharedVenueName(events))
  return title === did ? null : title
}

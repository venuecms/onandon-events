import '@tanstack/react-start/server-only'
import { loadEventsByDids } from '#/lib/events/store'
import { fetchActorProfile, fetchActorProfiles } from './appview'
import { loadVenuePresence } from './presence'
import { sharedVenueName, venueTitle } from './profile'
import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile, VenuePresence } from './types'

// Collaborators, injectable so the resolution order is testable without an
// appview round trip or a populated store. Lives outside the serverFn module
// for the same VEN-841 reason as events/lookup.ts.
export type VenueLabelDeps = {
  fetchProfile?: typeof fetchActorProfile
  fetchProfiles?: typeof fetchActorProfiles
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
  // The batch of one, so there is exactly one resolution pipeline (memo,
  // presence shortcut, known-venue gate, profile fetch) to maintain.
  return (await loadVenueLabels([did], deps)).get(did) ?? null
}

// One resolution per unique DID: memo hits answer immediately, claimed
// presence names settle without touching the index, and the rest resolve
// through ONE order-index scan (loadEventsByDids) and ONE appview
// getProfiles call — a 25-venue packs screen on a cold memo was 25 full
// index hauls and 25 concurrent profile requests. Resolutions go through
// the process memo, so what the packs screen shows is exactly what event
// pages will show for five minutes.
export async function loadVenueLabels(
  dids: string[],
  deps: VenueLabelDeps = {},
): Promise<Map<string, string | null>> {
  const nowMs = deps.nowMs ?? Date.now()
  const cache = memo()
  const out = new Map<string, string | null>()
  const settle = (did: string, label: string | null, memoize = true) => {
    if (memoize) {
      if (cache.size >= LABEL_MEMO_MAX) cache.clear()
      cache.set(did, { label, atMs: nowMs })
    }
    out.set(did, label)
  }

  const misses: string[] = []
  for (const did of new Set(dids)) {
    const hit = cache.get(did)
    if (hit && nowMs - hit.atMs < LABEL_TTL_MS) out.set(did, hit.label)
    else misses.push(did)
  }
  if (misses.length === 0) return out

  const presences = await Promise.all(misses.map((d) => loadVenuePresence(d)))
  const residue: { did: string; presence: VenuePresence | null }[] = []
  misses.forEach((did, i) => {
    const presence = presences[i]
    if (presence?.name) settle(did, presence.name)
    else residue.push({ did, presence })
  })
  if (residue.length === 0) return out

  const eventsByDid = new Map<string, VenueEvent[]>()
  if (deps.loadEvents) {
    const loadEvents = deps.loadEvents
    await Promise.all(
      residue.map(async ({ did }) => {
        eventsByDid.set(did, await loadEvents(did))
      }),
    )
  } else {
    for (const event of await loadEventsByDids(residue.map((r) => r.did))) {
      const own = eventsByDid.get(event.did)
      if (own) own.push(event)
      else eventsByDid.set(event.did, [event])
    }
  }
  // The same gate fetchVenuePage applies, for the same reason: a DID that
  // neither claimed a presence here nor published events we indexed is not
  // a venue this app knows, and resolving it would turn this into an open
  // appview profile-lookup proxy for arbitrary DIDs. A bare DID is an
  // identifier, not a label, so the ungated settle to null.
  const gated = residue.filter(({ did, presence }) => {
    if (presence !== null || (eventsByDid.get(did) ?? []).length > 0) {
      return true
    }
    settle(did, null)
    return false
  })
  if (gated.length === 0) return out
  // Profiles for the survivors in one appview round trip (getProfiles)
  // instead of one getProfile per DID. The per-DID fetchProfile seam still
  // wins when supplied, so single-path fakes keep working.
  const fetchProfiles =
    deps.fetchProfiles ??
    (deps.fetchProfile
      ? async (ds: string[]) => {
          const fetchProfile = deps.fetchProfile ?? fetchActorProfile
          const entries = await Promise.all(
            ds.map(async (d): Promise<[string, ActorProfile | null]> => [
              d,
              await fetchProfile(d),
            ]),
          )
          return new Map(
            entries.flatMap(([d, p]) => (p ? [[d, p] as [string, ActorProfile]] : [])),
          )
        }
      : fetchActorProfiles)
  const profiles = await fetchProfiles(gated.map((r) => r.did))
  // An empty answer for a non-empty batch is a degraded appview, not 25
  // unlabeled publishers: serve the fallback labels for this render but
  // keep them out of the memo, or every event page in the process would
  // show bare DIDs for five minutes after one slow getProfiles call.
  const memoize = profiles.size > 0
  for (const { did, presence } of gated) {
    const events = eventsByDid.get(did) ?? []
    const title = venueTitle(
      did,
      presence,
      profiles.get(did) ?? null,
      sharedVenueName(events),
    )
    settle(did, title === did ? null : title, memoize)
  }
  return out
}

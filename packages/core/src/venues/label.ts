import {
  loadEventIdentityByUris,
  loadEventLocationsByUris,
  loadEventUrisByDids,
} from '../events/store.ts'
import { fetchActorProfile, fetchActorProfiles } from './appview.ts'
import { loadVenuePresence } from './presence.ts'
import {
  sharedVenueAddress,
  sharedVenueName,
  sharedVenueSite,
  venueTitle,
} from './profile.ts'
import { VENUE_NAME_SCAN_CAP } from './types.ts'
import type { EventIdentityFields, EventLocations } from '../db/reads.ts'
import type { EventLocation } from '../events/types.ts'
import type { ActorProfile, VenuePresence } from './types.ts'

// Everything a repo's own events imply about the venue behind it, each field
// under its own agreement rule (see sharedVenueName / sharedVenueSite /
// sharedVenueAddress) and all null when the events disagree — an aggregator
// implies nothing.
export type EventVenueIdentity = {
  name: string | null
  site: string | null
  address: EventLocation | null
}

// The batch skeleton the two derivations below share: given the URIs each
// repo published (the caller already holds them, so this costs no
// order-index scan), read the repos small enough to decide exactly — in one
// batch, so a caller asking about several (the packs screen) pays one round
// trip rather than one each — and derive per repo. Empty and over-cap repos
// imply nothing; the cap is VENUE_NAME_SCAN_CAP's argument, shared because
// deciding *any* of these exactly means reading every event.
async function deriveFromEvents<Row extends { did: string }, T>(
  urisByDid: Map<string, string[]>,
  empty: () => T,
  read: (uris: string[]) => Promise<Row[]>,
  derive: (events: Row[]) => T,
): Promise<Map<string, T>> {
  const out = new Map<string, T>()
  const toRead: string[] = []
  for (const [did, uris] of urisByDid) {
    if (uris.length === 0 || uris.length > VENUE_NAME_SCAN_CAP) {
      out.set(did, empty())
    } else {
      toRead.push(...uris)
    }
  }
  if (toRead.length) {
    const byDid = new Map<string, Row[]>()
    for (const event of await read(toRead)) {
      const own = byDid.get(event.did)
      if (own) own.push(event)
      else byDid.set(event.did, [event])
    }
    for (const did of urisByDid.keys()) {
      if (out.has(did)) continue
      out.set(did, derive(byDid.get(did) ?? []))
    }
  }
  return out
}

// The venue identity each repo's own events agree on — the venue page's
// read (VEN-1075). Deliberately NOT what the label batches below use: this
// one's store read plucks the outbound links out of the payload jsonb,
// which costs a per-row detoast the single-DID venue page can afford and a
// 25-DID packs batch cannot (see pgLoadEventIdentityByUris).
export async function venueEventIdentities(
  urisByDid: Map<string, string[]>,
): Promise<Map<string, EventVenueIdentity>> {
  return deriveFromEvents(
    urisByDid,
    (): EventVenueIdentity => ({ name: null, site: null, address: null }),
    loadEventIdentityByUris,
    (events: EventIdentityFields[]) => ({
      name: sharedVenueName(events),
      site: sharedVenueSite(events),
      address: sharedVenueAddress(events),
    }),
  )
}

// The venue name alone, over the slim locations-only read — what the label
// resolution below asks about every distinct publisher on a packs screen.
export async function venueEventNames(
  urisByDid: Map<string, string[]>,
): Promise<Map<string, string | null>> {
  return deriveFromEvents(
    urisByDid,
    (): string | null => null,
    loadEventLocationsByUris,
    (events: EventLocations[]) => sharedVenueName(events),
  )
}

// Collaborators, injectable so the resolution order is testable without an
// appview round trip or a populated store. Lives outside the serverFn module
// for the same VEN-841 reason as events/lookup.ts.
export type VenueLabelDeps = {
  fetchProfile?: typeof fetchActorProfile
  fetchProfiles?: typeof fetchActorProfiles
  // The order index's member strings, which answer both of the questions one
  // full per-repo event load used to: whether the app knows the repo at all,
  // and — for the repos small enough to decide — what its events name it.
  // One seam, because it is one read.
  loadEventUris?: typeof loadEventUrisByDids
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
// reloads must not silently hand out a second, divergent memo. Exported
// because it outlives a test file, which has to clear it between cases.
export const LABEL_MEMO_SEAM_KEY = '__venue_events_label_memo__'

type MemoEntry = { label: string | null; atMs: number }

function memo(): Map<string, MemoEntry> {
  const g = globalThis as typeof globalThis &
    Record<string, Map<string, MemoEntry> | undefined>
  const existing = g[LABEL_MEMO_SEAM_KEY]
  if (existing) return existing
  const created = new Map<string, MemoEntry>()
  g[LABEL_MEMO_SEAM_KEY] = created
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
// through ONE order-index scan and ONE appview getProfiles call — a 25-venue
// packs screen on a cold memo was 25 full index hauls and 25 concurrent
// profile requests. Resolutions go through the process memo, so what the
// packs screen shows is exactly what event pages will show for five minutes.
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

  // The same gate fetchVenueProfile applies, for the same reason: a DID that
  // neither claimed a presence here nor published events we indexed is not
  // a venue this app knows, and resolving it would turn this into an open
  // appview profile-lookup proxy for arbitrary DIDs. A bare DID is an
  // identifier, not a label, so the ungated settle to null. Answered from the
  // order index's member strings — no payload is read to decide it, and the
  // same strings are what the event-derived names below are read from, so the
  // index is scanned once for both.
  //
  // Capped per DID, because that is all either question needs: existence is
  // settled by one URI and the name derivation gives up above the cap, so an
  // aggregator's 50k URIs are never materialised just to be discarded.
  const loadUris = deps.loadEventUris ?? loadEventUrisByDids
  const urisByDid = await loadUris(
    residue.map((r) => r.did),
    { perDidLimit: VENUE_NAME_SCAN_CAP },
  )
  const gated = residue.filter(({ did, presence }) => {
    if (presence !== null || (urisByDid.get(did)?.length ?? 0) > 0) return true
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
            entries.flatMap(([d, p]) =>
              p ? [[d, p] as [string, ActorProfile]] : [],
            ),
          )
        }
      : fetchActorProfiles)
  // Independent of each other, and the event-derived name is only the third
  // fallback in venueTitle, so it rides the same gather as the profiles
  // rather than adding a round trip in front of them. Named off the URIs the
  // gate above already read — the survivors only.
  const [profiles, eventNames] = await Promise.all([
    fetchProfiles(gated.map((r) => r.did)),
    venueEventNames(
      new Map(gated.map(({ did }) => [did, urisByDid.get(did) ?? []])),
    ),
  ])
  // An empty answer for a non-empty batch is a degraded appview, not 25
  // unlabeled publishers: serve the fallback labels for this render but
  // keep them out of the memo, or every event page in the process would
  // show bare DIDs for five minutes after one slow getProfiles call.
  const memoize = profiles.size > 0
  for (const { did, presence } of gated) {
    const title = venueTitle(
      did,
      presence,
      profiles.get(did) ?? null,
      eventNames.get(did) ?? null,
    )
    settle(did, title === did ? null : title, memoize)
  }
  return out
}

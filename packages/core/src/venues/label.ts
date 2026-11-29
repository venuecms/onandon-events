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

export type EventVenueIdentity = {
  name: string | null
  site: string | null
  address: EventLocation | null
}

// Empty and over-cap repos imply nothing: deciding exactly means reading every event.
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

// Not for the label batches: this read detoasts the payload jsonb per row,
// affordable for one venue page but not a 25-DID packs batch.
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

export type VenueLabelDeps = {
  fetchProfile?: typeof fetchActorProfile
  fetchProfiles?: typeof fetchActorProfiles
  loadEventUris?: typeof loadEventUrisByDids
  nowMs?: number
}

// Route preloads on hover would otherwise resolve once per card. Nulls are
// memoised too, or an unlabelled DID re-pays the lookup on every hover.
const LABEL_TTL_MS = 5 * 60 * 1000
// Reaching this means something is walking DIDs, so the memo is cleared wholesale.
const LABEL_MEMO_MAX = 500
// On globalThis so dev module reloads don't create a second memo; tests clear it by this key.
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

// Resolved the way the venue page titles itself, not from this event's place:
// the repo may be an aggregator. Null when only the DID identifies the repo.
export async function loadVenueLabel(
  did: string,
  deps: VenueLabelDeps = {},
): Promise<string | null> {
  return (await loadVenueLabels([did], deps)).get(did) ?? null
}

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

  // Same gate as fetchVenueProfile: resolving DIDs this app doesn't know would
  // make it an open appview profile-lookup proxy.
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
  const [profiles, eventNames] = await Promise.all([
    fetchProfiles(gated.map((r) => r.did)),
    venueEventNames(
      new Map(gated.map(({ did }) => [did, urisByDid.get(did) ?? []])),
    ),
  ])
  // An empty answer is a degraded appview: don't memoise its fallback labels.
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

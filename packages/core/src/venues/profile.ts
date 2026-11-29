import { isObject } from '../utils.ts'
import { safeHref } from '../url.ts'
import { cleanStr } from '../events/parse.ts'
import { tokenize } from '../events/text.ts'
import type { EventLocation, VenueEvent } from '../events/types.ts'
import { VENUE_PROFILE_COLLECTION } from './types.ts'
import type {
  ActorProfile,
  VenuePresence,
  VenuePresenceRecord,
} from './types.ts'

// Shared with the front end: nothing here may reach the store, redis, or the network.

export function parseActorProfile(data: unknown): ActorProfile | null {
  if (!isObject(data)) return null
  const profile: ActorProfile = {}
  const handle = cleanStr(data.handle)
  // The appview uses this sentinel for accounts it cannot resolve.
  if (handle && handle !== 'handle.invalid') profile.handle = handle
  const displayName = cleanStr(data.displayName)
  if (displayName) profile.displayName = displayName
  const avatar = safeHref(cleanStr(data.avatar))
  if (avatar) profile.avatar = avatar
  const description = cleanStr(data.description)
  if (description) profile.description = description
  return Object.keys(profile).length ? profile : null
}

export function presenceFromRecord(data: unknown): VenuePresence | null {
  if (!isObject(data)) return null
  const presence: VenuePresence = {}
  const name = cleanStr(data.name)
  if (name) presence.name = name
  const description = cleanStr(data.description)
  if (description) presence.description = description
  const url = safeHref(cleanStr(data.url))
  if (url) presence.url = url
  return Object.keys(presence).length ? presence : null
}

export function buildVenuePresenceRecord(
  presence: VenuePresence,
  createdAt: string,
): VenuePresenceRecord {
  return { $type: VENUE_PROFILE_COLLECTION, ...presence, createdAt }
}

// Any disagreement means the repo (maybe an aggregator) implies nothing.
function agreedLocationValue<T>(
  events: Pick<VenueEvent, 'locations'>[],
  pick: (locations: EventLocation[]) => T | undefined,
  keyOf: (value: T) => string,
): T | null {
  let agreed: T | null = null
  let agreedKey: string | null = null
  for (const event of events) {
    const candidate = pick(event.locations)
    if (candidate === undefined) continue
    const key = keyOf(candidate)
    if (agreedKey === null) {
      agreed = candidate
      agreedKey = key
    } else if (key !== agreedKey) {
      return null
    }
  }
  return agreed
}

export function sharedVenueName(
  events: Pick<VenueEvent, 'locations'>[],
): string | null {
  return agreedLocationValue(
    events,
    (locations) => locations.find((l) => l.name)?.name,
    (name) => name.trim().toLowerCase(),
  )
}

// Origins are intersected across events (so a ticket link doesn't veto); a site
// is implied only when exactly one survives.
export function sharedVenueSite(
  events: Pick<VenueEvent, 'uris'>[],
): string | null {
  let shared: Set<string> | null = null
  for (const event of events) {
    const origins = new Set<string>()
    for (const entry of event.uris) {
      // Rows come off payload jsonb; array entries aren't guaranteed well-formed.
      if (!entry || typeof entry.uri !== 'string') continue
      const href = safeHref(entry.uri)
      if (href) origins.add(new URL(href).origin)
    }
    if (origins.size === 0) continue
    if (shared === null) {
      shared = origins
    } else {
      const kept = new Set<string>()
      for (const origin of origins) {
        if (shared.has(origin)) kept.add(origin)
      }
      if (kept.size === 0) return null
      shared = kept
    }
  }
  if (shared?.size !== 1) return null
  const [site] = shared
  return site
}

// Name excluded: it labels the room and is spelled inconsistently at one address.
const ADDRESS_FIELDS = [
  'street',
  'locality',
  'region',
  'postalCode',
  'country',
] as const

function addressKey(l: EventLocation): string {
  return ADDRESS_FIELDS.map((f) => (l[f] ?? '').trim().toLowerCase()).join('\n')
}

// Name-only entries (e.g. "Online") don't veto.
export function sharedVenueAddress(
  events: Pick<VenueEvent, 'locations'>[],
): EventLocation | null {
  return agreedLocationValue(
    events,
    (locations) =>
      locations.find((l) => l.street || l.locality || l.postalCode),
    addressKey,
  )
}

// A handle account never suppresses the venue name (`{fylkingen}` ⊂ `{fylkingen, bsky, social}`).
// One-sided: a venue named after its domain still matches its account.
const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+$/i

// Token subset, not substring: a substring test would merge "Bar" into "Barbican".
function sameVenue(venue: string, account: string): boolean {
  if (HANDLE_RE.test(account.trim()) && !HANDLE_RE.test(venue.trim())) {
    return false
  }
  const left = new Set(tokenize(venue))
  const right = new Set(tokenize(account))
  if (!left.size || !right.size) return venue.trim() === account.trim()
  const [small, big] = left.size <= right.size ? [left, right] : [right, left]
  for (const token of small) if (!big.has(token)) return false
  return true
}

// `name` is null when it matches the account. Don't link `name`: /venues/$did is
// the repo's page, which may carry many venues.
export type EventVenueLine = {
  name: string | null
  account: string | null
}

export function eventVenueLine(
  venueName: string | undefined,
  accountLabel: string | null,
): EventVenueLine {
  const venue = cleanStr(venueName)
  if (!venue) return { name: null, account: accountLabel }
  if (!accountLabel) return { name: venue, account: null }
  if (sameVenue(venue, accountLabel)) {
    return { name: null, account: accountLabel }
  }
  return { name: venue, account: accountLabel }
}

export function venueTitle(
  did: string,
  presence: VenuePresence | null,
  profile: ActorProfile | null,
  eventVenueName: string | null,
): string {
  return (
    presence?.name ??
    profile?.displayName ??
    eventVenueName ??
    profile?.handle ??
    did
  )
}

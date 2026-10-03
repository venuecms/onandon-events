import { isObject } from '#/lib/utils'
import { safeHref } from '#/lib/url'
import { cleanStr } from '#/lib/events/parse'
import type { VenueEvent } from '#/lib/events/types'
import { VENUE_PROFILE_COLLECTION } from './types'
import type { ActorProfile, VenuePresence, VenuePresenceRecord } from './types'

// Pure venue-identity helpers, shared by server fns and components — nothing
// here may import the store or other server-only modules.

// Shape-checks an app.bsky.actor.getProfile response. The appview is outside
// our trust boundary, so every field is re-validated; an unusable payload
// yields null rather than a partially-garbage profile.
export function parseActorProfile(data: unknown): ActorProfile | null {
  if (!isObject(data)) return null
  const profile: ActorProfile = {}
  const handle = cleanStr(data.handle)
  // The appview uses this sentinel for accounts it cannot resolve.
  if (handle && handle !== 'handle.invalid') profile.handle = handle
  const displayName = cleanStr(data.displayName)
  if (displayName) profile.displayName = displayName
  // The avatar is rendered as an <img src>, so it gets the same href gate as
  // any other untrusted URL.
  const avatar = safeHref(cleanStr(data.avatar))
  if (avatar) profile.avatar = avatar
  const description = cleanStr(data.description)
  if (description) profile.description = description
  return Object.keys(profile).length ? profile : null
}

// Reads a presence payload (redis mirror or repo record) back into the
// editable shape, dropping fields another writer malformed.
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
  // toClaimInput already drops blank fields, so the spread writes only the
  // provided ones.
  return { $type: VENUE_PROFILE_COLLECTION, ...presence, createdAt }
}

// The venue name the DID's own events agree on. Since network discovery the
// publishing repo may be an aggregator carrying many venues' events, so a
// name is only derived when every located event names the same place —
// disagreement means the DID is not one venue and no name is implied.
export function sharedVenueName(events: VenueEvent[]): string | null {
  let name: string | null = null
  for (const event of events) {
    const candidate = event.locations.find((l) => l.name)?.name
    if (!candidate) continue
    if (name === null) name = candidate
    else if (candidate !== name) return null
  }
  return name
}

// Display-name precedence for a venue page: what the venue declared about
// itself, then its appview display name, then the name its events carry, then
// its handle, then the bare DID.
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

import { isObject } from '#/lib/utils'
import { safeHref } from '#/lib/url'
import { cleanStr } from '#/lib/events/parse'
import { tokenize } from '#/lib/events/text'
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
export function sharedVenueName(
  events: Pick<VenueEvent, 'locations'>[],
): string | null {
  let name: string | null = null
  for (const event of events) {
    const candidate = event.locations.find((l) => l.name)?.name
    if (!candidate) continue
    if (name === null) name = candidate
    else if (candidate !== name) return null
  }
  return name
}

// A label venueTitle fell back to a handle for: no spaces, at least one dot,
// and nothing but the characters a handle may hold. A handle is an address,
// not a name — "Fylkingen" beside `fylkingen.bsky.social` is the venue's name
// *added*, not repeated, so an account that reads as a handle never
// suppresses one.
//
// It would otherwise suppress it more often than anything else does:
// `{fylkingen}` is a subset of `{fylkingen, bsky, social}`, so the subset rule
// below reads a handle as naming the same venue and then shows the handle.
//
// One-sided deliberately. A *venue* named after its domain ("inkonst.se" on
// the site, "Inkonst" on the account) is the same venue written two ways, and
// exempting that direction too would print both.
const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+$/i

// Whether two names describe the same venue, so an event page says it once.
//
// Token subset rather than string equality: the two names come from different
// systems — one is a VenueCMS site name, the other an atproto display name —
// so they agree in substance far more often than byte for byte ("Edition" vs
// "Edition Festival", "INKONST" vs "Inkonst"). Subset rather than substring,
// because a substring test also merges "Bar" into "Barbican", which are not
// the same venue. tokenize folds case and diacritics, which is most of what
// differs in practice.
//
// Both empty (a name of nothing but emoji) falls back to the trimmed strings,
// or every such name would read as matching every other.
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

// The publisher line on an event page, which has to answer two questions that
// are usually — but not always — the same: which venue put this event on, and
// which repo published the record (VEN-1027).
//
// They diverge for every VenueCMS site that has not connected its own atproto
// account: those publish through the shared venuecms.com identity, so the
// repo label reads "VenueCMS" for a FRIM event and the venue's name appears
// nowhere. When they agree, `name` is null and the caller shows the account
// alone — a venue with its own account is named once, as it was before.
//
// `name` is deliberately not a link: /venues/$did is the *repo's* page, and
// labelling it with one of the many venues it carries would point a name at a
// page about something else (the VEN-844 rule). The account keeps the link.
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

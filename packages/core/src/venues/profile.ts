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

// Pure venue-identity helpers, shared by the appview readers and the front
// end — nothing here may reach the store, redis, or the network.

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
// The agreement rule every event-implied identity fact shares, spelled once:
// each event nominates at most one candidate; candidates are compared by a
// folded key; any disagreement means the repo implies nothing, and the first
// candidate's own spelling is what agreement returns. One body so the veto
// and the folding cannot diverge between the name and the address — case
// folds everywhere, because "Larrys Corner" and "LARRYS CORNER" are one
// place written two ways, and an address line that prints while the name
// beside it vetoes would be the same rule reaching opposite conclusions.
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

// The website the DID's own events agree on, under the sharedVenueName rule.
// A sidecar-backed publisher links each event back to its page on the venue's
// own site (VenueCMS publishes these as the record's "Event page" uri), so
// the origin those links share is the venue's site — knowable without the
// venue ever claiming its page here.
//
// Per event, every http(s) uri is a candidate origin — the gate is safeHref,
// the same one that decides whether a uri may render as an anchor at all.
// Across events the candidates are intersected rather than compared whole:
// an event that links its page *and* a ticket shop still agrees with its
// siblings about the page. A site is implied only when exactly one origin
// survives — an aggregator's events intersect to nothing, and a single
// event linking two origins says which of them is "the" site of nothing.
//
// Not agreedLocationValue, deliberately: that rule compares one candidate
// per event, and this one intersects candidate *sets* — forcing it into the
// shared skeleton would cost the ticket-link tolerance above.
export function sharedVenueSite(
  events: Pick<VenueEvent, 'uris'>[],
): string | null {
  let shared: Set<string> | null = null
  for (const event of events) {
    const origins = new Set<string>()
    for (const entry of event.uris) {
      // Belt to the SQL reader's braces: the rows come off payload jsonb,
      // and a hand-repaired record can hold junk inside an array the store
      // read only guarantees is an array.
      if (!entry || typeof entry.uri !== 'string') continue
      const href = safeHref(entry.uri)
      if (href) origins.add(new URL(href).origin)
    }
    if (origins.size === 0) continue
    if (shared === null) {
      shared = origins
    } else {
      // Rebuilt rather than deleted from in place: mutating a Set mid-walk
      // is legal but reads like a bug, and the next reader should not have
      // to verify it.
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

// The address fields two events must agree on to be locating one place. The
// name is deliberately not among them — it is the *room's* label, spelled by
// whoever published the record, and "Larrys" vs "larrys corner" at one street
// address is one venue written two ways, not two venues.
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

// The postal address the DID's own events agree on — sharedVenueName's rule
// applied to the address fields, for the header line the Location Page frame
// prints under the venue's name (VEN-1075). Name-only entries (a virtual
// event's "Online") locate nothing and don't veto; events at genuinely
// different addresses do, so an association that books a different room each
// night implies no address rather than a wrong one. The first agreeing entry
// is returned whole, coordinates and name included, so a map link built from
// it is as exact as the record allows.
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

// First-run state lives client-side in localStorage: whether the viewer has
// been through (or dismissed) onboarding, which interest tags they chose,
// and which region they picked. It is deliberately not *only* account state
// — onboarding exists precisely for viewers who have no account yet; for
// signed-in viewers the same picks are additionally saved to the account
// (see lib/onboarding/prefs) so they survive a new device.

import { readPref, writePref } from '#/lib/client-prefs'
import { coordParam, usableCoords } from '#/lib/events/filter'
import { cleanParam } from '#/lib/search'
import type { StorageLike } from '#/lib/client-prefs'
import type { EventFilters } from '#/lib/events/types'

const ONBOARDED_KEY = 'atoll:onboarded'
const INTERESTS_KEY = 'atoll:interests'
const REGION_KEY = 'atoll:region'
const LOCATION_PROMPT_KEY = 'atoll:location-prompt'

export const MAX_INTERESTS = 8
// Longer than any real tag; a value past this is index noise or a forged
// payload, and it would otherwise be stored and rendered verbatim.
const MAX_INTEREST_LENGTH = 64

// The one identity rule for an interest tag, shared with the welcome
// screen's chip dedup so "already selected" and "already saved" can never
// disagree.
export function tagKey(tag: string): string {
  return tag.trim().toLowerCase()
}

// `storage` is a test seam; omitted, the client-prefs default applies.
export function isOnboarded(storage?: StorageLike | null): boolean {
  return readPref(ONBOARDED_KEY, storage) === '1'
}

export function markOnboarded(storage?: StorageLike | null): void {
  writePref(ONBOARDED_KEY, '1', storage)
}

// Whether this device has been shown the location explainer (VEN-1063). Its
// own flag rather than the onboarded one: the explainer comes from the header
// control, which a viewer who never opens /welcome still sees, and answering
// one of the two must not answer the other. Like the onboarded flag it marks
// the device, so clearSavedPicks leaves it alone — and like every preference
// here, an unreachable storage degrades to "not yet seen", which costs at
// most one more ask per page.
export function locationPromptSeen(storage?: StorageLike | null): boolean {
  return readPref(LOCATION_PROMPT_KEY, storage) === '1'
}

export function markLocationPromptSeen(storage?: StorageLike | null): void {
  writePref(LOCATION_PROMPT_KEY, '1', storage)
}

// Normalized through cleanParam (trimmed, empties and the pickers' "all"
// sentinel dropped — an interest the feed can't filter by is dead weight),
// deduped by tagKey (first spelling wins), capped. Applied on read as well
// as write so a hand-edited or stale payload can't balloon the chip row or
// hold a cap slot with a tag no chip renders.
export function normalizeInterests(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const value = cleanParam(tag)
    if (!value || value.length > MAX_INTEREST_LENGTH) continue
    const key = tagKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= MAX_INTERESTS) break
  }
  return out
}

// The region the viewer picked during onboarding: the feed's geo params.
// Shared with the account-prefs payload, so parseRegion is the one gate both
// localStorage and the server fn input pass through.
export type SavedRegion = { lat: number; lng: number; city?: string }

export function parseRegion(value: unknown): SavedRegion | null {
  if (typeof value !== 'object' || value === null) return null
  const { lat, lng, city } = value as {
    lat?: unknown
    lng?: unknown
    city?: unknown
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat)) return null
  if (typeof lng !== 'number' || !Number.isFinite(lng)) return null
  if (!usableCoords(lat, lng)) return null
  // coordParam keeps every copy of a region byte-identical to the form every
  // other store holds, so a region read back from storage compares equal to
  // the one that was picked.
  const region: SavedRegion = { lat: coordParam(lat), lng: coordParam(lng) }
  if (typeof city === 'string') {
    const cleaned = cleanParam(city)
    if (cleaned) region.city = cleaned
  }
  return region
}

export function readRegion(storage?: StorageLike | null): SavedRegion | null {
  const raw = readPref(REGION_KEY, storage)
  if (!raw) return null
  try {
    return parseRegion(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveRegion(
  region: SavedRegion | null,
  storage?: StorageLike | null,
): void {
  const parsed = region === null ? null : parseRegion(region)
  writePref(
    REGION_KEY,
    parsed === null ? null : JSON.stringify(parsed),
    storage,
  )
}

// The one shape gate for an interests payload, shared between localStorage
// and the account-prefs server fn so the two stores can't drift on what a
// valid list is. null means "not an interests list at all"; the caller
// decides whether that degrades (readInterests) or rejects (prefs input).
export function parseInterests(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((t): t is string => typeof t === 'string')) return null
  return normalizeInterests(value)
}

export function readInterests(storage?: StorageLike | null): string[] {
  const raw = readPref(INTERESTS_KEY, storage)
  if (!raw) return []
  try {
    return parseInterests(JSON.parse(raw)) ?? []
  } catch {
    return []
  }
}

export function saveInterests(
  tags: string[],
  storage?: StorageLike | null,
): void {
  const normalized = normalizeInterests(tags)
  writePref(
    INTERESTS_KEY,
    normalized.length === 0 ? null : JSON.stringify(normalized),
    storage,
  )
}

// Picks → All Events search params, for finish() and a signed-out viewer.
//
// The region is not among them any more (VEN-1085): onboarding writes it to
// the location store on its way out (see the welcome screen's save effect),
// and the feed it lands on reads the store. Putting it here as well would
// have been the coordinates in a URL — the one place they must not be — and
// the restore it leaned on is gone.
export function picksSearch(tag?: string): EventFilters {
  return tag === undefined ? {} : { tag: [tag] }
}

// The region/interests pair as both stores hold it: localStorage on this
// device, and DiscoveryPrefs on the account. Structural on purpose — prefs.ts
// reaches the auth KV, and nothing in the client gate needs to import it.
export type SavedPicks = {
  region: SavedRegion | null
  interests: readonly string[]
}

// What the welcome gate is asked about, all of it read from this device. Only
// the signed-out landing page asks (VEN-1098).
export type WelcomeGate = SavedPicks & {
  // This device has been through onboarding, or dismissed it.
  onboarded: boolean
}

// Whether the landing page owes this visitor the setup screen rather than a
// feed (VEN-1064).
//
// The onboarded flag short-circuits everything, and has to: finishing the setup
// screen with no picks at all is allowed, and dismissing the nudge is an answer
// rather than a snooze — so without it a viewer who declined would be sent back
// here on every visit.
export function needsWelcome(gate: WelcomeGate): boolean {
  if (gate.onboarded) return false
  return gate.region === null && gate.interests.length === 0
}

// The gate as this device holds it, for every caller that has to ask it rather
// than being handed one. Here and not at each call site so "what does this
// device say" cannot be assembled two slightly different ways.
export function readWelcomeGate(storage?: StorageLike | null): WelcomeGate {
  return {
    onboarded: isOnboarded(storage),
    region: readRegion(storage),
    interests: readInterests(storage),
  }
}

// Where the signed-out landing page belongs for this device, or null to stay on
// it.
//
// An onboarded visitor goes to the listing (VEN-1087): For You is composed from
// an account's follows and saves, so signed out there is nothing to compose it
// from, and the listing can still be about the location they picked.
//
// Keyed on the onboarded flag rather than on the picks, deliberately: finishing
// the screen with a blank form is allowed, so picks would strand the viewer this
// rule exists for.
export type LandingRedirect = '/welcome' | '/events'

export function landingRedirect(gate: WelcomeGate): LandingRedirect | null {
  if (needsWelcome(gate)) return '/welcome'
  if (gate.onboarded) return '/events'
  return null
}

// Where signing in lands (VEN-1101). For You is what an account is *for* here —
// it is composed from follows and saves, so having one is the whole difference
// between a feed and a listing — and it is the answer however empty that feed
// turns out to be: a viewer who follows nobody reads FollowNothingNote there,
// which is a cause they can act on.
//
// The setup screen is the one thing that outranks it, on the same gate the
// landing page asks, so "has this device been through onboarding" has one
// answer across the app.
//
// The type states the bug it fixes: `/events` is not reachable from here. That
// is where landingRedirect sends an onboarded *signed-out* visitor — the search
// page is the page you get for having no account — and a sign-in started from
// there used to inherit the URL and come straight back to it.
//
// Device-scoped, like the gate: the answer is needed before the OAuth round
// trip, when there is no session to read an account's prefs through. So a
// returning viewer on a new browser (or one denying storage) reads as never set
// up and gets the setup screen. Which is the answer the landing gate already
// gives that device signed out — and once they are signed in, /welcome fills
// its pickers from their account and finishes onto For You in one tap.
export type SignInLanding = '/welcome' | '/'

export function signInLanding(gate: WelcomeGate): SignInLanding {
  return needsWelcome(gate) ? '/welcome' : '/'
}

// Sign-out hygiene: the picks were just persisted to (or made on behalf of)
// the account that is leaving, and a shared browser's next viewer must not
// inherit them — or worse, upload them to their own account from /welcome.
// The onboarded flag stays: it marks the device, not the account.
export function clearSavedPicks(storage?: StorageLike | null): void {
  writePref(INTERESTS_KEY, null, storage)
  writePref(REGION_KEY, null, storage)
}

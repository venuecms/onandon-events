// First-run state lives client-side in localStorage, deliberately not *only* as
// account state — onboarding exists precisely for viewers who have no account
// yet. For signed-in viewers the same picks are also saved to the account.

import {
  normalizeInterests,
  parseInterests,
  parseRegion,
} from '@onandon/events-contracts/primitives'
import { readPref, writePref } from '#/lib/client-prefs'
import type { DiscoveryPrefs, SavedRegion } from '@onandon/events-contracts'
import type { StorageLike } from '#/lib/client-prefs'
import type { EventFilters } from '#/lib/events/types'

const ONBOARDED_KEY = 'atoll:onboarded'
const INTERESTS_KEY = 'atoll:interests'
const REGION_KEY = 'atoll:region'
const LOCATION_PROMPT_KEY = 'atoll:location-prompt'

// The picks' own normalization lives in @onandon/events-contracts: localStorage and the
// account-prefs endpoint pass through the same gates, which is what lets a
// region read back off this device compare equal to one saved from another.
export {
  MAX_INTERESTS,
  normalizeInterests,
  parseInterests,
  parseRegion,
  tagKey,
} from '@onandon/events-contracts/primitives'
export type { SavedRegion } from '@onandon/events-contracts/primitives'

// `storage` is a test seam; omitted, the client-prefs default applies.
export function isOnboarded(storage?: StorageLike | null): boolean {
  return readPref(ONBOARDED_KEY, storage) === '1'
}

export function markOnboarded(storage?: StorageLike | null): void {
  writePref(ONBOARDED_KEY, '1', storage)
}

// Whether this device has been shown the location explainer. Its own flag
// rather than the onboarded one: the explainer comes from the header control,
// which a viewer who never opens /welcome still sees. An unreachable storage
// degrades to "not yet seen", which costs at most one more ask per page.
export function locationPromptSeen(storage?: StorageLike | null): boolean {
  return readPref(LOCATION_PROMPT_KEY, storage) === '1'
}

export function markLocationPromptSeen(storage?: StorageLike | null): void {
  writePref(LOCATION_PROMPT_KEY, '1', storage)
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

/**
 * The region the discovery rail should be ranked around.
 *
 * The device first: it is the region picked most recently *here*. The account's
 * copy covers the case the device cannot — a viewer who onboarded on another
 * browser, where nothing in this localStorage knows where they are and the
 * rail would otherwise offer the unlocated global ranking.
 *
 * Its own function because the two sources used to be joined on the server and
 * the rail is now what joins them: a public read cannot know the account's
 * copy, so dropping it here is silent and looks like the rail simply not
 * knowing the viewer's city.
 */
export function railRegion(
  device: SavedRegion | null,
  prefs: DiscoveryPrefs | null,
): SavedRegion | null {
  return device ?? prefs?.region ?? null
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

// Picks → All Events search params, for finish() and a signed-out viewer. The
// region is not among them: onboarding writes it to the location store on its
// way out, and the feed it lands on reads the store. Putting it here as well
// would have been the coordinates in a URL.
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
// the signed-out landing page asks.
export type WelcomeGate = SavedPicks & {
  // This device has been through onboarding, or dismissed it.
  onboarded: boolean
}

// Whether the landing page owes this visitor the setup screen rather than a
// feed. The onboarded flag short-circuits everything, and has to: finishing
// setup with no picks is allowed, and dismissing the nudge is an answer rather
// than a snooze, so without it a viewer who declined would be sent back every
// visit.
export function needsWelcome(gate: WelcomeGate): boolean {
  if (gate.onboarded) return false
  return gate.region === null && gate.interests.length === 0
}

// The gate as this device holds it, for every caller that has to ask rather
// than being handed one — so "what does this device say" cannot be assembled
// two slightly different ways.
export function readWelcomeGate(storage?: StorageLike | null): WelcomeGate {
  return {
    onboarded: isOnboarded(storage),
    region: readRegion(storage),
    interests: readInterests(storage),
  }
}

// Where the signed-out landing page belongs for this device, or null to stay.
// An onboarded visitor goes to the listing: For You is composed from an
// account's follows and saves, so signed out there is nothing to compose it
// from. Keyed on the onboarded flag rather than on the picks, deliberately:
// finishing the screen with a blank form is allowed, so picks would strand the
// viewer this rule exists for.
export type LandingRedirect = '/welcome' | '/events'

export function landingRedirect(gate: WelcomeGate): LandingRedirect | null {
  if (needsWelcome(gate)) return '/welcome'
  if (gate.onboarded) return '/events'
  return null
}

// Where signing in lands: For You, however empty that feed turns out to be,
// with the setup screen the one thing that outranks it. Device-scoped, like the
// gate — the answer is needed before the OAuth round trip, so a returning
// viewer on a new browser reads as never set up. `/events` is deliberately not
// reachable from here: a sign-in started there used to inherit the URL and come
// back to it.
export type SignInLanding = '/welcome' | '/'

export function signInLanding(gate: WelcomeGate): SignInLanding {
  return needsWelcome(gate) ? '/welcome' : '/'
}

// Sign-out hygiene: the picks were just persisted to the account that is
// leaving, and a shared browser's next viewer must not inherit them — or upload
// them to their own account from /welcome. The onboarded flag stays: it marks
// the device.
export function clearSavedPicks(storage?: StorageLike | null): void {
  writePref(INTERESTS_KEY, null, storage)
  writePref(REGION_KEY, null, storage)
}

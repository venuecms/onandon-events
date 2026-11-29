// localStorage, not only account state: onboarding is for viewers with no account yet.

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

export {
  MAX_INTERESTS,
  normalizeInterests,
  parseInterests,
  parseRegion,
  tagKey,
} from '@onandon/events-contracts/primitives'
export type { SavedRegion } from '@onandon/events-contracts/primitives'

export function isOnboarded(storage?: StorageLike | null): boolean {
  return readPref(ONBOARDED_KEY, storage) === '1'
}

export function markOnboarded(storage?: StorageLike | null): void {
  writePref(ONBOARDED_KEY, '1', storage)
}

// Its own flag: the header control shows the explainer to viewers who never open /welcome.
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

/** The device's region first; the account's covers a viewer who onboarded elsewhere. */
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

// The region is left out: it goes to the location store, not the URL.
export function picksSearch(tag?: string): EventFilters {
  return tag === undefined ? {} : { tag: [tag] }
}

// Structural: prefs.ts reaches the auth KV, which the client gate must not import.
export type SavedPicks = {
  region: SavedRegion | null
  interests: readonly string[]
}

export type WelcomeGate = SavedPicks & {
  onboarded: boolean
}

// The onboarded flag short-circuits: finishing with no picks or dismissing is an answer.
export function needsWelcome(gate: WelcomeGate): boolean {
  if (gate.onboarded) return false
  return gate.region === null && gate.interests.length === 0
}

export function readWelcomeGate(storage?: StorageLike | null): WelcomeGate {
  return {
    onboarded: isOnboarded(storage),
    region: readRegion(storage),
    interests: readInterests(storage),
  }
}

// Keyed on the onboarded flag, not the picks: a blank form is a valid finish.
export type LandingRedirect = '/welcome' | '/events'

export function landingRedirect(gate: WelcomeGate): LandingRedirect | null {
  if (needsWelcome(gate)) return '/welcome'
  if (gate.onboarded) return '/events'
  return null
}

// Device-scoped: the answer is needed before the OAuth round trip.
export type SignInLanding = '/welcome' | '/'

export function signInLanding(gate: WelcomeGate): SignInLanding {
  return needsWelcome(gate) ? '/welcome' : '/'
}

// A shared browser's next viewer must not inherit the picks; the onboarded flag stays.
export function clearSavedPicks(storage?: StorageLike | null): void {
  writePref(INTERESTS_KEY, null, storage)
  writePref(REGION_KEY, null, storage)
}

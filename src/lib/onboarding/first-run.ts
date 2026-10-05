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
  // coordParam keeps every copy of a region byte-identical to the URL form
  // the filter bar writes, so a region read back from storage compares equal
  // to the one that was picked.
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

// Picks → All Events search params. The one translation both exits use —
// finish() for a signed-out viewer and For You's "Your picks" row — so the
// two can't drift apart. The city key is always present (explicitly
// undefined when absent) for the same reason geoFilterPatch's is: spread
// into a merge, it must clear a stale label rather than keep it.
export function picksSearch(
  region: SavedRegion | null,
  tag?: string,
): EventFilters {
  const search: EventFilters = region
    ? { lat: region.lat, lng: region.lng, city: region.city }
    : {}
  if (tag !== undefined) search.tag = tag
  return search
}

// Sign-out hygiene: the picks were just persisted to (or made on behalf of)
// the account that is leaving, and a shared browser's next viewer must not
// inherit them — or worse, upload them to their own account from /welcome.
// The onboarded flag stays: it marks the device, not the account.
export function clearSavedPicks(storage?: StorageLike | null): void {
  writePref(INTERESTS_KEY, null, storage)
  writePref(REGION_KEY, null, storage)
}

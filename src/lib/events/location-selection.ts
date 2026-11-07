// What the top bar's location control last had picked, persisted so the next
// visit filters the same way (VEN-1047). Three states, because "no location"
// is two different facts: `anywhere` is a choice the viewer made (and must
// not be overridden by a re-apply), while an absent entry just means they
// never chose. Tags and text queries are deliberately not persisted — the
// location is where the viewer *is*, the rest is what they were looking for
// that day.
//
// `near-me` keeps the coordinates of the last successful geolocation grant,
// so a returning viewer gets their local feed immediately instead of a
// permission prompt — the coordinates are re-asked only when they pick
// Near Me again.
//
// localStorage through the client-prefs seam, like SavedRegion: it works
// signed-out, and it marks the device the way `atoll:onboarded` does.

import { readPref, writePref } from '#/lib/client-prefs'
import { parseRegion } from '#/lib/onboarding/first-run'
import type { StorageLike } from '#/lib/client-prefs'

const LOCATION_KEY = 'atoll:location'

export type LocationSelection =
  | { kind: 'city'; lat: number; lng: number; city: string }
  | { kind: 'near-me'; lat: number; lng: number }
  | { kind: 'anywhere' }

// The one shape gate for a stored selection. The payload is untrusted
// (hand-edited storage, a stale schema), so anything that doesn't parse —
// including coordinates parseRegion rejects — reads as "no selection" rather
// than throwing or half-applying. Coordinates ride through parseRegion so
// every stored copy is byte-identical to the URL form the filter bar writes.
export function parseLocationSelection(
  value: unknown,
): LocationSelection | null {
  if (typeof value !== 'object' || value === null) return null
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'anywhere') return { kind: 'anywhere' }
  if (kind !== 'city' && kind !== 'near-me') return null
  const region = parseRegion(value)
  if (region === null) return null
  if (kind === 'city') {
    // A city selection without a usable label cannot be re-applied as the
    // thing that was picked (the label is what the control shows), so it
    // does not survive the gate.
    if (!region.city) return null
    return { kind, lat: region.lat, lng: region.lng, city: region.city }
  }
  return { kind, lat: region.lat, lng: region.lng }
}

export function readLocationSelection(
  storage?: StorageLike | null,
): LocationSelection | null {
  const raw = readPref(LOCATION_KEY, storage)
  if (!raw) return null
  try {
    return parseLocationSelection(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveLocationSelection(
  selection: LocationSelection | null,
  storage?: StorageLike | null,
): void {
  const parsed =
    selection === null ? null : parseLocationSelection(selection)
  writePref(
    LOCATION_KEY,
    parsed === null ? null : JSON.stringify(parsed),
    storage,
  )
}

// The geo params a stored selection re-applies on a location-less URL, or
// null when there is nothing to apply — `anywhere` and "never chose" both
// leave the URL alone. Matches geoFilterPatch's contract: `city` is present
// but explicitly undefined for near-me, so a merge clears a stale label.
export function storedLocationPatch(
  selection: LocationSelection | null,
): { lat: number; lng: number; city: string | undefined } | null {
  if (selection === null || selection.kind === 'anywhere') return null
  return {
    lat: selection.lat,
    lng: selection.lng,
    city: selection.kind === 'city' ? selection.city : undefined,
  }
}

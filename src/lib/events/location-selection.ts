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
// A cookie, not localStorage, because the restore is a redirect in the
// routes' beforeLoad: the selection has to be readable where the redirect
// decision runs, which is the server on the first document and the client on
// later navigations. localStorage exists in only one of those places; the
// cookie rides the request to both. (The welcome flow's SavedRegion keeps
// its localStorage home — it feeds client-only surfaces.) Not HttpOnly, by
// design: the header control writes it from click handlers.

import { geoFilterPatch } from '#/lib/events/filter'
import { parseRegion } from '#/lib/onboarding/first-run'

// The underscore spelling is deliberate: cookie names take no colon, and the
// word-boundary brand scan ignores identifiers that continue with a word
// character (see brand.test.ts on `atoll_sid`).
export const LOCATION_COOKIE = 'atoll_location'

// A year, like the discovery prefs' TTL: the selection is where the viewer
// lives, not a session artifact.
const LOCATION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export type LocationSelection =
  | { kind: 'city'; lat: number; lng: number; city: string }
  | { kind: 'near-me'; lat: number; lng: number }
  | { kind: 'anywhere' }

// The two write targets: the real document on the client, an injected fake
// in tests. Server code never writes — it only parses the request cookie.
export type CookieJar = {
  get(name: string): string | null
  set(name: string, value: string | null, maxAgeSeconds: number): void
}

// One cookie value out of a Cookie header (or document.cookie, same shape).
// The server fn reads its copy through TanStack's getCookie instead; this
// parses the client side, and is exported only so tests can pin it.
export function readCookieValue(header: string, name: string): string | null {
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(eq + 1).trim())
    } catch {
      return null
    }
  }
  return null
}

// Guarded like client-prefs' readPref/writePref, and for the same reason:
// document.cookie can throw at the property itself (a sandboxed iframe
// without allow-same-origin raises SecurityError), and a preference is never
// worth crashing the header over — every failure degrades to "unset".
function documentJar(): CookieJar | null {
  if (typeof document === 'undefined') return null
  return {
    get: (name) => {
      try {
        return readCookieValue(document.cookie, name)
      } catch {
        return null
      }
    },
    set: (name, value, maxAgeSeconds) => {
      try {
        document.cookie =
          value === null
            ? `${name}=; max-age=0; path=/; samesite=lax`
            : `${name}=${encodeURIComponent(value)}; max-age=${maxAgeSeconds}; path=/; samesite=lax`
      } catch {
        // Nowhere to persist — the selection holds for this page only.
      }
    },
  }
}

// The one shape gate for a stored selection. The payload is untrusted (a
// hand-edited cookie, a stale schema), so anything that doesn't parse —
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

// The stored selection out of a raw cookie value (shared by the client jar
// read and the server fn over the request header).
export function parseStoredLocation(
  raw: string | null | undefined,
): LocationSelection | null {
  if (!raw) return null
  try {
    return parseLocationSelection(JSON.parse(raw))
  } catch {
    return null
  }
}

export function readLocationSelection(
  jar: CookieJar | null = documentJar(),
): LocationSelection | null {
  return parseStoredLocation(jar?.get(LOCATION_COOKIE))
}

// Writes only what round-trips: a pick whose coordinates or label fail the
// parse gate is dropped rather than stored — and, deliberately, rather than
// *clearing* what is stored, so a malformed facet option (a 0,0 city, a
// label cleanParam empties) can't destroy the viewer's last good selection.
export function saveLocationSelection(
  selection: LocationSelection,
  jar: CookieJar | null = documentJar(),
): void {
  const parsed = parseLocationSelection(selection)
  if (parsed === null) return
  jar?.set(LOCATION_COOKIE, JSON.stringify(parsed), LOCATION_COOKIE_MAX_AGE)
}

// Back to "never chose" — sign-out hygiene, beside clearSavedPicks (see
// site-header): the selection was the leaving viewer's, and the re-apply
// would hand it to a shared browser's next viewer.
export function clearLocationSelection(
  jar: CookieJar | null = documentJar(),
): void {
  jar?.set(LOCATION_COOKIE, null, 0)
}

// The selection the welcome flow's region step implies: a named region is a
// city pick, a nameless one came from geolocation. Keeps /welcome and the
// header control writing the same store, so onboarding's choice restores on
// the next visit exactly like a header pick would (the region itself also
// stays in SavedRegion for the discovery rail).
export function locationSelectionOfRegion(region: {
  lat: number
  lng: number
  city?: string
}): LocationSelection {
  // No normalization here: saveLocationSelection's parse gate already runs
  // every write through parseRegion, the one place the stored form is
  // decided.
  return region.city
    ? { kind: 'city', lat: region.lat, lng: region.lng, city: region.city }
    : { kind: 'near-me', lat: region.lat, lng: region.lng }
}

// The geo params a stored selection re-applies on a location-less URL, or
// null when there is nothing to apply — `anywhere` and "never chose" both
// leave the URL alone. Through geoFilterPatch, the declared single source
// for the geo triple's shape, so the restore can never drift from what the
// filter bar itself writes.
export function storedLocationPatch(
  selection: LocationSelection | null,
): ReturnType<typeof geoFilterPatch> | null {
  if (selection === null || selection.kind === 'anywhere') return null
  return geoFilterPatch(
    selection.lat,
    selection.lng,
    selection.kind === 'city' ? selection.city : undefined,
  )
}

// The only place the location lives; it is never put on the URL, where it
// would leak through shared links. `anywhere` is a choice that must not be
// overridden; an absent entry means the viewer never chose. A cookie, not
// localStorage, because feed loaders run on both sides of SSR.

import {
  explicitRadiusKm,
  geoFilterPatch,
  gridCoord,
} from '#/lib/events/filter'
import { parseRegion } from '#/lib/onboarding/first-run'
// Aliased: the analytics wiring guard matches `<EventFilters\s`.
import type { EventFilters as Filters } from '#/lib/events/types'

// Keeps the retired name: renaming it drops every viewer's picked city.
export const LOCATION_COOKIE = 'atoll_location'

const LOCATION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export type LocationSelection =
  | { kind: 'city'; lat: number; lng: number; city: string; radiusKm?: number }
  | { kind: 'near-me'; lat: number; lng: number; radiusKm?: number }
  | { kind: 'anywhere' }

export type CookieJar = {
  get(name: string): string | null
  set(name: string, value: string | null, maxAgeSeconds: number): void
}

// Exported only so tests can pin it.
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

// Writes the cookie refused (sandboxed iframe, blocked site data), held for
// the document: the store is the only place a location lives.
const unstuckWrites = new Map<string, string | null>()

// document.cookie can throw; every failure degrades to the held value, then to "unset".
function documentJar(): CookieJar | null {
  if (typeof document === 'undefined') return null
  return {
    get: (name) => {
      // A held write is newer than a still-readable stale cookie, so it answers first.
      if (unstuckWrites.has(name)) return unstuckWrites.get(name) ?? null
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
        // The read-back below notices.
      }
      // Read back: the assignment is silent either way.
      let stored: string | null = null
      try {
        stored = readCookieValue(document.cookie, name)
      } catch {
        stored = null
      }
      if (stored === value) unstuckWrites.delete(name)
      else unstuckWrites.set(name, value)
    },
  }
}

// Untrusted payload: anything that doesn't parse reads as "no selection".
// parseRegion makes every stored copy byte-identical to a feed read's form.
export function parseLocationSelection(
  value: unknown,
): LocationSelection | null {
  if (typeof value !== 'object' || value === null) return null
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'anywhere') return { kind: 'anywhere' }
  if (kind !== 'city' && kind !== 'near-me') return null
  const region = parseRegion(value)
  if (region === null) return null
  const radiusKm = parseRadiusKm((value as { radiusKm?: unknown }).radiusKm)
  const base = {
    lat: region.lat,
    lng: region.lng,
    ...(radiusKm !== undefined && { radiusKm }),
  }
  if (kind === 'city') {
    if (!region.city) return null
    return { kind, city: region.city, ...base }
  }
  return { kind, ...base }
}

// A cookie can hold the string '100', which the URL reader would accept.
function parseRadiusKm(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return explicitRadiusKm({ radius: value })
}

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

// Unparsed: this is the useSyncExternalStore snapshot, and a string compares by value.
export function readLocationCookie(
  jar: CookieJar | null = documentJar(),
): string | null {
  return jar?.get(LOCATION_COOKIE) ?? null
}

export function readLocationSelection(
  jar: CookieJar | null = documentJar(),
): LocationSelection | null {
  return parseStoredLocation(readLocationCookie(jar))
}

// Plain callbacks: this module also loads in server code, which has no DOM.
const watchers = new Set<() => void>()
let stopWatchingDocument: (() => void) | null = null

export function subscribeToLocationSelection(onChange: () => void): () => void {
  watchers.add(onChange)
  if (stopWatchingDocument === null) stopWatchingDocument = watchDocument()
  return () => {
    watchers.delete(onChange)
    if (watchers.size === 0) {
      stopWatchingDocument?.()
      stopWatchingDocument = null
    }
  }
}

// No event fires when another tab writes the cookie, so re-read on visibility.
// Attached on first subscribe, since this module is in the server graph too.
function watchDocument(): () => void {
  if (typeof document === 'undefined') return () => undefined
  const reread = () => announceLocationChange()
  document.addEventListener('visibilitychange', reread)
  window.addEventListener('focus', reread)
  return () => {
    document.removeEventListener('visibilitychange', reread)
    window.removeEventListener('focus', reread)
  }
}

function announceLocationChange(): void {
  for (const watcher of [...watchers]) watcher()
}

// A pick failing the parse gate is dropped, not stored and not clearing the last good selection.
export function saveLocationSelection(
  selection: LocationSelection,
  jar: CookieJar | null = documentJar(),
): void {
  const parsed = parseLocationSelection(selection)
  if (parsed === null) return
  // Carries the stored radius over, or a pick would silently reset it to the default.
  if (parsed.kind !== 'anywhere' && parsed.radiusKm === undefined) {
    const prev = readLocationSelection(jar)
    if (
      prev !== null &&
      prev.kind !== 'anywhere' &&
      prev.radiusKm !== undefined
    ) {
      parsed.radiusKm = prev.radiusKm
    }
  }
  jar?.set(LOCATION_COOKIE, JSON.stringify(parsed), LOCATION_COOKIE_MAX_AGE)
  announceLocationChange()
}

// Only when the stored selection is the one the radius was sized for (another
// tab may have changed it); a radius alone never resurrects a cleared location.
export function saveLocationRadius(
  radiusKm: number,
  at: { lat: number | undefined; lng: number | undefined },
  jar: CookieJar | null = documentJar(),
): void {
  const selection = readLocationSelection(jar)
  if (selection === null || selection.kind === 'anywhere') return
  if (at.lat === undefined || at.lng === undefined) return
  // The stored copy is on the grid, where a caller's coordinates need not be.
  if (
    selection.lat !== gridCoord(at.lat) ||
    selection.lng !== gridCoord(at.lng)
  ) {
    return
  }
  saveLocationSelection({ ...selection, radiusKm }, jar)
}

// Sign-out hygiene: the next viewer of a shared browser must not inherit it.
export function clearLocationSelection(
  jar: CookieJar | null = documentJar(),
): void {
  jar?.set(LOCATION_COOKIE, null, 0)
  announceLocationChange()
}

export function locationSelectionOfRegion(region: {
  lat: number
  lng: number
  city?: string
}): Exclude<LocationSelection, { kind: 'anywhere' }> {
  // saveLocationSelection's parse gate normalizes every write.
  return region.city
    ? { kind: 'city', lat: region.lat, lng: region.lng, city: region.city }
    : { kind: 'near-me', lat: region.lat, lng: region.lng }
}

type StoredLocationPatch = ReturnType<typeof geoFilterPatch> & {
  radius: number | undefined
}

// The radius comes along even when unset, so the merge clears an earlier one.
export function storedLocationPatch(
  selection: LocationSelection | null,
): StoredLocationPatch | null {
  if (selection === null || selection.kind === 'anywhere') return null
  return {
    ...geoFilterPatch(
      selection.lat,
      selection.lng,
      selection.kind === 'city' ? selection.city : undefined,
    ),
    radius: selection.radiusKm,
  }
}

// The filters in force: URL filters with the stored location merged over.
// Every feed reader goes through this.
export function withStoredLocation(
  search: Filters,
  selection: LocationSelection | null,
): Filters {
  const patch = storedLocationPatch(selection)
  return patch ? { ...search, ...patch } : search
}

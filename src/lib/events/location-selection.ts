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
// `radiusKm` rides with either located kind (VEN-1047 follow-up): the radius
// sizes the location, so a viewer who widened Stockholm to 100 km gets
// Stockholm at 100 km back. Only a radius the viewer set is stored — the
// default stays the app's to change (see explicitRadiusKm).
//
// This is the *only* place the location lives (VEN-1085). It used to be
// mirrored onto the URL — the routes' beforeLoad redirected a location-less
// visit to the stored one — which put the viewer's coordinates in the address
// bar of every page they looked at, and so in every link they shared. Now the
// store is read where the filters are assembled instead, and the geo params
// are not part of a feed route's search at all (see toUrlFilters).
//
// A cookie, not localStorage, because the filters are assembled on both sides
// of the SSR boundary: the loader that primes the feed read runs on the server
// for the first document and on the client for every navigation after it.
// localStorage exists in only one of those places; the cookie rides the
// request to both, so the server renders the located feed rather than an
// unlocated one the client then has to re-fetch. (The welcome flow's
// SavedRegion keeps its localStorage home — it feeds client-only surfaces.)
// Not HttpOnly, by design: the header control writes it from click handlers.

import { explicitRadiusKm, geoFilterPatch } from '#/lib/events/filter'
import { parseRegion } from '#/lib/onboarding/first-run'
// Aliased as the routes alias it: the analytics wiring guard recognizes the
// component of the same name by its opening-tag spelling, which a generic
// type position would otherwise reproduce.
import type { EventFilters as Filters } from '#/lib/events/types'

// The underscore spelling is deliberate: cookie names take no colon, and the
// word-boundary brand scan ignores identifiers that continue with a word
// character (see brand.test.ts on `atoll_sid`).
export const LOCATION_COOKIE = 'atoll_location'

// A year, like the discovery prefs' TTL: the selection is where the viewer
// lives, not a session artifact.
const LOCATION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export type LocationSelection =
  | { kind: 'city'; lat: number; lng: number; city: string; radiusKm?: number }
  | { kind: 'near-me'; lat: number; lng: number; radiusKm?: number }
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

// A write the cookie did not keep, held for the rest of the document.
//
// Cookies are not always writable: a sandboxed iframe without
// allow-same-origin throws at the property itself, and a browser set to block
// site data accepts the assignment and stores nothing. Before VEN-1085 that
// cost the viewer only the *persistence* — the pick still went onto the URL,
// so it filtered the visit it was made in. Now the store is the only place a
// location lives, and a press that reaches neither would be a control that
// does nothing observable at all: nothing stored, so nothing for the
// subscribers to re-read, so the trigger goes on reading "Anywhere".
//
// So an unstuck write lives here instead, and the jar answers from it. Scoped
// to the document, which is as long as the choice can hold without somewhere
// to persist it, and exactly what the URL used to give it.
const unstuckWrites = new Map<string, string | null>()

// Guarded like client-prefs' readPref/writePref, and for the same reason:
// document.cookie can throw at the property itself, and a preference is never
// worth crashing the header over — every failure degrades to the fallback
// above, and absent that to "unset".
function documentJar(): CookieJar | null {
  if (typeof document === 'undefined') return null
  return {
    get: (name) => {
      // A held write answers first, and has to: it is there precisely
      // because the cookie refused it, which makes it the newer of the two —
      // a stale cookie that is still *readable* while writes are being
      // dropped would otherwise shadow every pick the viewer made.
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
        // Nowhere to persist. The read-back below is what notices.
      }
      // Did it stick? Read back rather than trusting the assignment, which is
      // silent either way. A clear reads back as absent, which is what it
      // asked for — so it matches, and drops any held value with it.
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

// The one shape gate for a stored selection. The payload is untrusted (a
// hand-edited cookie, a stale schema), so anything that doesn't parse —
// including coordinates parseRegion rejects — reads as "no selection" rather
// than throwing or half-applying. Coordinates ride through parseRegion so
// every stored copy is byte-identical to the form a feed read takes.
export function parseLocationSelection(
  value: unknown,
): LocationSelection | null {
  if (typeof value !== 'object' || value === null) return null
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'anywhere') return { kind: 'anywhere' }
  if (kind !== 'city' && kind !== 'near-me') return null
  const region = parseRegion(value)
  if (region === null) return null
  // A radius that cannot size a circle is dropped alone — the location is
  // still good, and the effective-radius fallback covers its absence.
  const radiusKm = parseRadiusKm((value as { radiusKm?: unknown }).radiusKm)
  const base = {
    lat: region.lat,
    lng: region.lng,
    ...(radiusKm !== undefined && { radiusKm }),
  }
  if (kind === 'city') {
    // A city selection without a usable label cannot be re-applied as the
    // thing that was picked (the label is what the control shows), so it
    // does not survive the gate.
    if (!region.city) return null
    return { kind, city: region.city, ...base }
  }
  return { kind, ...base }
}

// Same posture as the coordinates: untrusted, so anything that is not a
// positive finite number reads as "not stored" rather than throwing or
// matching nothing. The type gate is this module's (a cookie can hold the
// string '100', which the URL reader would accept); what counts as a *set*
// radius past it is explicitRadiusKm's call, the same one the URL gets.
function parseRadiusKm(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return explicitRadiusKm({ radius: value })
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

// The stored value as it stands, unparsed. Exported because that is the
// snapshot useSyncExternalStore compares (see use-stored-location.ts): a
// string compares by value, where a parsed selection is a fresh object on
// every read and would re-render forever.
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

// Who to tell when the selection changes. Since the location left the URL
// (VEN-1085) a pick is no longer a navigation, so nothing re-renders by
// itself: the header control, the feed and the map all read this store during
// render, and a write has to reach them the way any external store's does.
// Plain callbacks rather than an event target, because the one subscriber is
// useSyncExternalStore (see use-stored-location.ts) and this module is
// imported by server code that has no DOM to dispatch on.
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

// The other tab. This is one cookie for the browser, not one per tab, and no
// event fires when another tab writes it (cookieStore's change event is
// Chromium-only) — so a tab left open goes on filtering by the location it
// last read and then flips at whatever unrelated re-render comes next.
//
// A tab coming back into view is when that matters and when it is cheap to
// fix: re-reading then converges the two at the moment the viewer could
// notice a difference. A re-read that finds the same value costs nothing —
// the snapshot is a string, so React compares it and renders nothing.
//
// Attached on the first subscriber rather than at import, because this module
// is in the server graph too (the loaders read the store through it) and
// subscribing is something only React on the client does.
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

// Every write below ends here, so a surface can subscribe once and hear about
// all of them. Deliberately after the cookie is set: a subscriber re-reads the
// store rather than taking a value from us.
function announceLocationChange(): void {
  for (const watcher of [...watchers]) watcher()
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
  // The radius survives a pick that doesn't name one, here rather than at
  // the call sites: every surface that picks a location (the header, the
  // map's prompt, the welcome flow) would otherwise have to remember to
  // carry it, and the one that forgot would silently shrink the viewer's
  // stored 100 km back to the default. A pick that does name one wins, and
  // an explicit Anywhere drops it with the location it sized.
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

// The radius picker's write (VEN-1047 follow-up): the stored selection with
// its radius replaced — but only when the stored selection is the location
// the radius was sized for. The picker is rendered from the store, so the two
// agree in the ordinary case; what they can disagree about is another tab,
// which shares this cookie and cannot tell this one it changed it. A radius
// widened for Stockholm must not come to rest on the Lisbon the other tab
// picked. The coordinates compare exactly, because both sides pass through
// the same coordParam precision (see the parse gate).
//
// With nothing located stored there is nothing the radius modifies, so
// Anywhere and "never chose" stay as they are — a radius alone must never
// resurrect a cleared location.
export function saveLocationRadius(
  radiusKm: number,
  at: { lat: number | undefined; lng: number | undefined },
  jar: CookieJar | null = documentJar(),
): void {
  const selection = readLocationSelection(jar)
  if (selection === null || selection.kind === 'anywhere') return
  if (selection.lat !== at.lat || selection.lng !== at.lng) return
  saveLocationSelection({ ...selection, radiusKm }, jar)
}

// Back to "never chose" — sign-out hygiene, beside clearSavedPicks (see
// site-header): the selection was the leaving viewer's, and the re-apply
// would hand it to a shared browser's next viewer.
export function clearLocationSelection(
  jar: CookieJar | null = documentJar(),
): void {
  jar?.set(LOCATION_COOKIE, null, 0)
  announceLocationChange()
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
}): Exclude<LocationSelection, { kind: 'anywhere' }> {
  // No normalization here: saveLocationSelection's parse gate already runs
  // every write through parseRegion, the one place the stored form is
  // decided.
  return region.city
    ? { kind: 'city', lat: region.lat, lng: region.lng, city: region.city }
    : { kind: 'near-me', lat: region.lat, lng: region.lng }
}

// The geo filters a stored selection contributes, or null when it
// contributes none — `anywhere` and "never chose" both leave the filters
// unlocated. Through geoFilterPatch, the declared single source for the geo
// triple's shape, so the store can never drift from what a feed read takes.
//
// The geo triple plus the radius that sizes it, on geoFilterPatch so the
// triple's shape keeps its one source.
type StoredLocationPatch = ReturnType<typeof geoFilterPatch> & {
  radius: number | undefined
}

// The radius comes along explicitly even when unset, so the merge below sets
// every geo key rather than leaving one behind for an earlier location.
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

// The filters actually in force: what the URL asked for, searched where the
// store says (VEN-1085). Every surface that reads a feed goes through this —
// the loader that primes the page, the component that renders it, the header
// control that labels the location, the radius picker beside it — so there is
// one answer to "where is this viewer searching" and the URL is not it.
//
// Unconditional, because the search it is given cannot carry a location any
// more (see toUrlFilters): what used to be a URL-wins gate here, and a
// beforeLoad redirect that put the stored location back on the URL, are the
// same thing this replaces.
//
// The whole patch merged over the search, rather than a label computed on the
// side, so every reader downstream goes on asking the same filter helpers the
// same question about the same shape.
export function withStoredLocation(
  search: Filters,
  selection: LocationSelection | null,
): Filters {
  const patch = storedLocationPatch(selection)
  return patch ? { ...search, ...patch } : search
}

import {
  coordParam,
  haversineKm,
  locationCoords,
  usableCoords,
} from '#/lib/events/filter'
import { addressRows, addressText } from '#/lib/display'
import type { EventLocation } from '#/lib/events/types'

export type MapPlatform = 'apple' | 'android' | 'web'

// `lat`/`lng` only when the record carries an exact pin for this line.
export type MapTarget = {
  label: string
  lat?: number
  lng?: number
}

// `map` is null for a line that isn't an address (a virtual event's `#uri`
// entry): a map search for "Jitsi" is worse than no link.
export type AddressLine = {
  label: string
  name: string | undefined
  rows: string[]
  map: MapTarget | null
}

type Coords = { lat: number; lng: number }

// A country alone doesn't count: `{country: 'SE'}` is the minimal valid entry,
// and a map search for a nation is directions to nothing.
function isPostal(l: EventLocation): boolean {
  if (l.street || l.locality || l.postalCode || l.region) return true
  return Boolean(l.country && l.name)
}

// Gated on coordPair too, so an unsendable coordinate is no coordinate all the
// way through rather than a fallback text search in mapHref.
function sendableCoords(l: EventLocation): Coords | null {
  const coords = locationCoords(l)
  if (!coords) return null
  if (!usableCoords(coords.lat, coords.lng)) return null
  return coordPair(coords.lat, coords.lng) === null ? null : coords
}

// 10 m: one venue's records repeat its coordinate from different geocoders.
const SPOT_TOLERANCE_KM = 0.01

// `locations[]` is uncapped, so the pairwise comparison needs a bound.
const MAX_SPOTS = 8

// Measured, not gridded: two points straddling a grid cell must still agree.
// Every pair, because "within 10 m" doesn't chain and a bounding box wraps at ±180.
function soleSpot(spots: Coords[]): Coords | null {
  const distinct = new Map<string, Coords>()
  for (const spot of spots) {
    // Keyed at the precision hrefs are sent at, so the cap counts distinct answers.
    const key = `${coordParam(spot.lat)},${coordParam(spot.lng)}`
    if (distinct.has(key)) continue
    if (distinct.size === MAX_SPOTS) return null
    distinct.set(key, spot)
  }
  if (distinct.size === 0) return null
  const unique = [...distinct.values()]
  const [first] = unique
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const a = unique[i]
      const b = unique[j]
      if (haversineKm(a.lat, a.lng, b.lat, b.lng) > SPOT_TOLERANCE_KM) {
        return null
      }
    }
  }
  return first
}

// `spots` pools every coordinate attached to the line; soleSpot votes once at
// the end, so the steps below stay independent.
type Draft = {
  label: string
  name?: string
  rows: string[]
  postal: boolean
  spots: Coords[]
}

// The record's address and geo halves are separate entries for one venue, so
// coordinates are folded into the line they belong to — only when unambiguous,
// since an aggregator can name two venues in one record.
export function addressLines(locations: EventLocation[]): AddressLine[] {
  const { drafts, loose } = toDrafts(locations)
  const lines = dedupeByLabel(foldNamedGeo(drafts))

  // Only when exactly one line renders: a bare name is also what a second venue
  // without an address looks like. Pooled, so a disagreeing coordinate can contest.
  if (loose.length > 0 && lines.length === 1) lines[0].spots.push(...loose)

  // Name trimmed here, not in the fold, which compares it verbatim against labels.
  return lines.map(({ label, name, rows, postal, spots }) => {
    const spot = soleSpot(spots)
    const line = { label, name: name?.trim() || undefined, rows }
    if (spot) {
      return { ...line, map: { label, lat: spot.lat, lng: spot.lng } }
    }
    return { ...line, map: postal ? { label } : null }
  })
}

// The first named line, so the heading never sends the viewer somewhere the
// [ map ] link doesn't. `fallbackName` (the sidecar's raw venue) applies only
// when no line renders, and never gets a map: a promoter is not a building.
export function headingPlace(
  lines: AddressLine[],
  fallbackName: string | null | undefined,
): { name: string; map: MapTarget | null } | null {
  for (const line of lines) {
    if (line.name) return { name: line.name, map: line.map }
  }
  if (lines.length > 0) return null
  const fallback = fallbackName?.trim()
  return fallback ? { name: fallback, map: null } : null
}

// Step 1: a coordinate-only entry isn't a line — it's a loose coordinate.
function toDrafts(locations: EventLocation[]): {
  drafts: Draft[]
  loose: Coords[]
} {
  const drafts: Draft[] = []
  const loose: Coords[] = []
  for (const l of locations) {
    const coords = sendableCoords(l)
    const label = addressText(l)
    const rows = addressRows(l)

    // Asked of what the line would print: addressText joins blank fields into
    // `" ,  "`. A blank entry's coordinate still goes to the loose pool.
    if (!l.name?.trim() && rows.length === 0) {
      if (coords) loose.push(coords)
      continue
    }
    drafts.push({
      label,
      name: l.name,
      rows,
      postal: isPostal(l),
      spots: coords ? [coords] : [],
    })
  }
  return { drafts, loose }
}

// Step 2: a named geo entry's coordinates go to the address line of the same
// name (case-insensitive). One pass, since `locations[]` is uncapped.
function foldNamedGeo(drafts: Draft[]): Draft[] {
  const byName = new Map<string, { repeats: Draft[]; hosts: Draft[] }>()
  for (const draft of drafts) {
    const { name } = draft
    if (name === undefined) continue
    let group = byName.get(name.toLowerCase())
    if (!group) {
      group = { repeats: [], hosts: [] }
      byName.set(name.toLowerCase(), group)
    }
    // A line whose whole label is the name is the flattened geo member.
    if (draft.label === name) group.repeats.push(draft)
    else group.hosts.push(draft)
  }
  const folded = new Set<Draft>()
  for (const { repeats, hosts } of byName.values()) {
    if (repeats.length === 0) continue
    // Exactly one distinct host label; with two, nothing says which owns the pin.
    if (new Set(hosts.map((d) => d.label)).size !== 1) continue
    const [host] = hosts
    for (const repeat of repeats) {
      host.spots.push(...repeat.spots)
      folded.add(repeat)
    }
  }
  return drafts.filter((d) => !folded.has(d))
}

// Step 3: identical labels are one place (and one React key). Name and rows
// move together, never grafted from different copies.
function dedupeByLabel(drafts: Draft[]): Draft[] {
  const lines: Draft[] = []
  const byLabel = new Map<string, Draft>()
  for (const draft of drafts) {
    const seen = byLabel.get(draft.label)
    if (seen) {
      seen.spots.push(...draft.spots)
      seen.postal ||= draft.postal
      if (seen.rows.length === 0 && draft.rows.length > 0) {
        seen.name = draft.name
        seen.rows = draft.rows
      }
      continue
    }
    byLabel.set(draft.label, draft)
    lines.push(draft)
  }
  return lines
}

// Finiteness first (usableCoords passes NaN), then usableCoords again on the
// rounded pair, which can rebuild the 0,0 sentinel.
function coordPair(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const [la, ln] = [coordParam(lat), coordParam(lng)]
  return usableCoords(la, ln) ? `${la},${ln}` : null
}

// https everywhere, never `geo:`: in-app browsers fail on it with
// ERR_UNKNOWN_URL_SCHEME, and Google Maps claims the https URL as an app link.
export function mapHref(target: MapTarget, platform: MapPlatform): string {
  const { label, lat, lng } = target
  const ll = lat !== undefined && lng !== undefined ? coordPair(lat, lng) : null
  // With `ll` fixing the point, `q` is read as the pin's label, not a search.
  if (platform === 'apple') {
    const q = `q=${encodeURIComponent(label)}`
    return ll
      ? `https://maps.apple.com/?${q}&ll=${ll}`
      : `https://maps.apple.com/?${q}`
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ll ?? label)}`
}

// iPadOS 13+ sends a desktop `Macintosh` UA, so touch points separate it from a Mac.
export function detectMapPlatform(
  userAgent: string,
  maxTouchPoints: number,
): MapPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'apple'
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'apple'
  if (/Android/i.test(userAgent)) return 'android'
  return 'web'
}

// Desktop only: phones hand off to an app, leaving an empty tab. `null`
// (pre-hydration) is false for the same reason.
export function opensInNewTab(platform: MapPlatform | null): boolean {
  return platform === 'web'
}

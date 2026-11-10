import {
  coordParam,
  haversineKm,
  locationCoords,
  usableCoords,
} from '#/lib/events/filter'
import { addressRows, addressText } from '#/lib/display'
import type { EventLocation } from '#/lib/events/types'

// Where a tap on an address goes (VEN-1005). On a phone it hands off to the map
// program the viewer already uses; on a desktop there is no such program, so it
// opens Google Maps. Pure and client-safe apart from the hook at the bottom.

export type MapPlatform = 'apple' | 'android' | 'web'

// `lat`/`lng` are present only when the record carries a coordinate this line
// can honestly claim (see addressLines): a coordinate is an exact pin, where the
// text is a geocoder's guess.
export type MapTarget = {
  label: string
  lat?: number
  lng?: number
}

// One place under the event cover, and where it opens. `map` is null for a line
// that is not an address at all: `locations[]` is a union and toLocations() drops
// the `$type`, so a virtual event's `#uri` entry arrives here as nothing but a
// name — and a map search for "Jitsi" is a worse answer than no link.
//
// `label` is the whole address joined on one line, because it is what a map
// provider is sent and what the fold and the dedup key on. The page prints
// `name` over `rows` instead (VEN-1044).
export type AddressLine = {
  label: string
  name: string | undefined
  rows: string[]
  map: MapTarget | null
}

type Coords = { lat: number; lng: number }

// Whether an entry locates a place precisely enough to send someone to. A `#uri`
// entry and a legacy name-only entry both reduce to a bare name, and nothing
// about a name says it is somewhere you can go.
//
// A country alone is the exception: `country` is the address variant's one
// *required* field, so `{country: 'SE'}` is the minimal valid entry, and a map
// search for a nation is directions to nothing.
function isPostal(l: EventLocation): boolean {
  if (l.street || l.locality || l.postalCode || l.region) return true
  return Boolean(l.country && l.name)
}

// The coordinate an entry can actually be sent to a map with. Gated on coordPair
// as well as on range, so an unsendable coordinate is treated as no coordinate
// the whole way through — otherwise a line classified as a pin here could fall
// back, in mapHref, to a text search of a label this module rejected.
function sendableCoords(l: EventLocation): Coords | null {
  const coords = locationCoords(l)
  if (!coords) return null
  if (!usableCoords(coords.lat, coords.lng)) return null
  return coordPair(coords.lat, coords.lng) === null ? null : coords
}

// How far apart two coordinates can be and still be one place: 10 m, the
// resolution the map groups its markers at. A venue's records repeat its
// coordinate but not always from the same geocoder, and that is agreement rather
// than a contradiction.
const SPOT_TOLERANCE_KM = 0.01

// How many *distinct* spellings of one place this will consider. `locations[]`
// comes off a record published by any repo on the network and is capped nowhere,
// so the pairwise comparison below needs a bound — and more than a handful of
// different coordinates for one place is not a record worth taking a pin from.
const MAX_SPOTS = 8

// The one spot a set of coordinates agrees on, or null.
//
// Measured, not gridded: the map's pinKey rounds to a fixed grid, which is right
// for grouping markers but wrong for asking whether two coordinates agree — a
// pair 2 mm apart that straddles a cell boundary would read as the record
// contradicting itself.
//
// Every pair, because both shortcuts are wrong. "Within 10 m" does not chain, so
// three spellings each 9 m from the next span 18 m and which one is `spots[0]`
// would let record order decide. A bounding box wraps at ±180, so spellings at
// `179.99999` and `-179.99999` give a two-metre box a coordinate half a world
// away sits inside unseen. Pairwise haversine is exact, symmetric and periodic
// in Δlng: 28 comparisons at the cap rather than 64.
function soleSpot(spots: Coords[]): Coords | null {
  const distinct = new Map<string, Coords>()
  for (const spot of spots) {
    // Keyed through coordParam, the precision this module actually sends at, so
    // the cap counts distinct *answers*. Keyed on the raw floats, nine entries
    // agreeing to eight decimal places — one coordinate as far as any href is
    // concerned — blew a cap meant for a record that cannot make up its mind.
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

// A line under construction. `spots` is every coordinate the record attaches to
// this line, *pooled* rather than resolved — the three steps below only ever add
// to it, and soleSpot runs once at the end over the whole pool.
//
// That is what makes the steps independent. Resolving at each step meant each one
// had to be told what the earlier ones concluded, and it got the answer wrong
// twice: collapsing the fold's pool to one representative let the dedup chain off
// it, and MAX_SPOTS bounded each vote rather than each place.
type Draft = {
  label: string
  name?: string
  rows: string[]
  postal: boolean
  spots: Coords[]
}

// The lines one event's `locations[]` renders, in record order, each with the map
// destination it opens — or null where it is not an address.
//
// A projection, not a map(): `locations[]` is not one entry per place. The
// lexicon's address and geo members are separate union variants and
// toLocations() flattens both into the same shape, so the ordinary record is
// *two* entries for one venue — the street in one, the coordinate in the other.
// Rendered one-for-one, the line that matters has no coordinate while the record
// plainly has one.
//
// So the record's geo half is folded into the address line it belongs to, and
// only when it is unambiguous which line that is. A *named* geo entry's
// coordinate goes to the entry carrying the same name and more besides; an
// *unnamed* one goes to the single line that renders, and only then — an
// aggregator repo can name two venues in one record, and lending one venue's
// coordinate to the other's line would open the wrong building with no sign
// anything is wrong.
//
// Three steps below build the lines and *pool* the coordinates the record
// attaches to each; the vote on whether a pool agrees happens once, at the end
// (see Draft).
export function addressLines(locations: EventLocation[]): AddressLine[] {
  const { drafts, loose } = toDrafts(locations)
  const lines = dedupeByLabel(foldNamedGeo(drafts))

  // Case 2, after the fold and the dedup rather than before them: a record that
  // repeats its address renders one line, and it should still get the one
  // coordinate the record carries.
  //
  // One line, and one only. Counting just the *addresses* is the tempting
  // loosening and it is wrong: a bare name is equally what a second venue named
  // without an address looks like, and the two are indistinguishable once
  // toLocations() has dropped the `$type`.
  //
  // Added to the pool, not assigned: a loose coordinate that disagrees with what
  // the line already holds has to be able to *contest* it, not just fill a gap.
  if (loose.length > 0 && lines.length === 1) lines[0].spots.push(...loose)

  // The one vote, over each line's whole pool. The heading is trimmed-or-absent
  // where the fold's `name` is verbatim: the fold compares it against labels the
  // record wrote, but a whitespace-only name would print as an empty bold line.
  return lines.map(({ label, name, rows, postal, spots }) => {
    const spot = soleSpot(spots)
    const line = { label, name: name?.trim() || undefined, rows }
    if (spot) {
      return { ...line, map: { label, lat: spot.lat, lng: spot.lng } }
    }
    return { ...line, map: postal ? { label } : null }
  })
}

// The place the event page's heading line names, beside the date and the time,
// and the map it opens (VEN-1055).
//
// The record's own location, not the publisher's venue. A VenueCMS site
// publishing through the shared venuecms.com identity put the *listing site's*
// name where a reader scanning the heading wants the room they are walking into.
// The publisher now reads as the credit below the title, so this line is free to
// answer "where".
//
// A projection of addressLines rather than of `locations[]`, so "the first place
// this record names" is a question with an answer and the heading cannot send a
// viewer somewhere the block's [ map ] link does not. The first *named* line,
// which is record order, so a named line with no map prints unlinked even when a
// later line is mappable. The one shape that gets out of step is a record whose
// first line is unnamed and whose second names somewhere else; no rule fixes
// that without costing the case it is indistinguishable from, so it is left
// half-right rather than every two-entry record left nameless.
//
// `fallbackName` is the sidecar's venue, and it backfills one case only:
// `lines.length === 0`, a record that shows no address at all. The looser gate
// this shipped with — "no line carries a name" — is the VEN-1055 bug: a record
// locating its event by address alone has a place, just no name for it, and that
// gate printed the publisher beside the time while the block below printed the
// street.
//
// The *raw* sidecar name, deliberately: the one eventVenueLine has collapsed is
// null whenever the account label matches it, which is the commonest shape in the
// corpus and the case the fallback is most obviously right for.
//
// The fallback never carries a map. It is the publisher's venue — a promoter as
// often as a building — and pinning it to a coordinate the record happens to
// carry would claim it is that spot.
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

// Step 1: the entries that have something to show, and the coordinates that do
// not. A coordinate-only entry is not a line — it is a coordinate for the line
// beside it (case 2 above).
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

    // Emptiness asked of what the line would *print*, not of the joined label.
    // addressText joins its fields verbatim with ", ", so `{locality: ' ',
    // postalCode: ' '}` comes back as `" ,  "` and survives even a trim. Neither
    // locates anything, and the line would render with no name and no rows — a
    // visibly empty block whose `[ map ]` link searches a space.
    //
    // `l.name` is the other field addressText reads, so it is checked beside the
    // rows: a name-only entry is a line. Trimmed for the test only; the draft
    // keeps the name verbatim, which is what foldNamedGeo compares against.
    //
    // The coordinate still goes to the loose pool, exactly as for an entry with no
    // address text at all: a record can write a blank address beside a real geo
    // entry, and that coordinate belongs to whatever line the record does name.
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

// Step 2 (case 1): a named geo entry's coordinates go to the address line of the
// same name, and the bare repeat is dropped — it reads nothing the address does
// not.
//
// Indexed by name in one pass rather than re-scanned per name: `locations[]` is
// uncapped and this runs inside the event page's server render. Insertion order
// is record order. Keyed case-insensitively, since the two halves of one record
// are hand-written often enough that `Fylkingen` and `fylkingen` turn up in one.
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
    // A line whose whole label is the venue name is the shape the lexicon's geo
    // member takes once flattened.
    if (draft.label === name) group.repeats.push(draft)
    else group.hosts.push(draft)
  }
  const folded = new Set<Draft>()
  for (const { repeats, hosts } of byName.values()) {
    if (repeats.length === 0) continue
    // Exactly one line gives this name an address. With none, the record only
    // ever names its venue; with two, nothing says which of them the coordinates
    // belong to. Counted by distinct *label*, not by entry: a record that merely
    // repeats its address entry names one place, and counting the copies would
    // leave the full address on a text search while a line reading nothing but
    // the venue name carried the real pin.
    if (new Set(hosts.map((d) => d.label)).size !== 1) continue
    const [host] = hosts
    for (const repeat of repeats) {
      host.spots.push(...repeat.spots)
      folded.add(repeat)
    }
  }
  return drafts.filter((d) => !folded.has(d))
}

// Step 3 (case 2's prerequisite): two entries that read identically are one place
// as far as the viewer can tell, and they would also collide as React keys. The
// surviving line pools their coordinates and their address-ness.
//
// The display split too, since VEN-1044: a label can be written two ways, and
// only a name with the address in its own fields yields rows for the stacked
// block. Both fields move together, never grafted — a later copy's rows under an
// earlier copy's heading would print a mixture no single entry wrote.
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

// A coordinate pair as a map provider can be sent it, or null when it cannot.
//
// coordParam is the repo's one answer to "a coordinate shortened for a URL" — the
// same 4 decimal places the geo filter params and the saved region use, which is
// the same ~10 m SPOT_TOLERANCE_KM calls one place. It also sidesteps
// `Number#toString` switching to exponent notation below 1e-6, which neither
// provider parses.
//
// Two gates on the way out: finiteness, because usableCoords answers true for NaN
// and a NaN would send `query=NaN,NaN`; then usableCoords on the *rounded* pair,
// because rounding can rebuild exactly the 0,0 sentinel it rejected upstream.
function coordPair(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const [la, ln] = [coordParam(lat), coordParam(lng)]
  return usableCoords(la, ln) ? `${la},${ln}` : null
}

// The href for a target on a given platform. Every branch builds the URL from
// encoded parts, so the record's text is data here and never syntax.
//
// https on all three, and deliberately not Android's `geo:` URI. An in-app
// browser has no handler registered for it and answers ERR_UNKNOWN_URL_SCHEME,
// replacing the event page with an error — and events get shared into exactly
// those browsers. A long-press also copies whatever the href is, and a `geo:` URI
// is useless pasted anywhere. Google Maps claims google.com/maps as a verified
// app link, so the https URL still opens the app.
export function mapHref(target: MapTarget, platform: MapPlatform): string {
  const { label, lat, lng } = target
  const ll = lat !== undefined && lng !== undefined ? coordPair(lat, lng) : null
  // maps.apple.com is a universal link, so it needs no URL scheme that could be
  // unregistered. With `ll` fixing the point, `q` is read as that pin's label
  // rather than as a search term — exactly the split we have.
  if (platform === 'apple') {
    const q = `q=${encodeURIComponent(label)}`
    return ll
      ? `https://maps.apple.com/?${q}&ll=${ll}`
      : `https://maps.apple.com/?${q}`
  }
  // Google's documented Maps URL API. The coordinate wins when there is one: a
  // pin rather than a search that can resolve to the wrong Main Street.
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ll ?? label)}`
}

// Which map program this device has, from the user agent. Pure over its two
// inputs so the UA zoo is testable without a browser.
//
// iPhone/iPad/iPod names every iOS browser, including Chrome (CriOS) and Firefox
// (FxiOS). iPadOS 13+ ships a desktop Safari UA that says `Macintosh` and
// nothing else, so touch points are what separate it from a Mac. Android is
// checked last, because an Android UA also says `Linux` but never `iPhone`.
//
// 'android' and 'web' share a destination but not a *target* (see opensInNewTab).
export function detectMapPlatform(
  userAgent: string,
  maxTouchPoints: number,
): MapPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'apple'
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'apple'
  if (/Android/i.test(userAgent)) return 'android'
  return 'web'
}

// Whether following this link should open a new tab: a desktop only, where the
// destination really is a web page and the event page should survive it. Both
// phone platforms hand the navigation to an app instead, so a tab opened for one
// is a tab the viewer comes back to empty. `null`, the pre-hydration answer, is
// false for the same reason — it is every device at once.
export function opensInNewTab(platform: MapPlatform | null): boolean {
  return platform === 'web'
}

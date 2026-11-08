import {
  coordParam,
  haversineKm,
  locationCoords,
  usableCoords,
} from '#/lib/events/filter'
import { addressRows, addressText } from '#/lib/display'
import type { EventLocation } from '#/lib/events/types'

// Where a tap on an address goes (VEN-1005). An address line used to be inert
// text, so getting directions meant selecting it, copying it, and pasting it
// somewhere else. The destination differs by device and that is the whole
// point of the issue: on a phone the address should hand off to the map
// program the viewer already uses, on a desktop there is no such program, so
// it opens Google Maps — which is where directions live.
//
// Pure and client-safe, like points.ts: the hook at the bottom is the only
// part that touches a browser.

export type MapPlatform = 'apple' | 'android' | 'web'

// Where one line opens. `lat`/`lng` are present only when the record carries
// a coordinate this line can honestly claim (see addressLines) — a coordinate
// is an exact pin, where the text is a geocoder's guess.
export type MapTarget = {
  label: string
  lat?: number
  lng?: number
}

// One place under the event cover, and where it opens. `map` is null for a
// line that is not an address at all: `locations[]` is a union and
// toLocations() drops the `$type`, so a virtual event's `#uri` entry arrives
// here as nothing but a name. Those stay the plain text they have always
// been — a map search for "Jitsi" is a worse answer than no link.
//
// `label` is still the whole address joined on one line, because it is what
// a map provider is sent and what the fold and the dedup key on. The page no
// longer prints it: the frame stacks each place as a bold `name` over the
// address `rows`, with a small map link out underneath (VEN-1044).
export type AddressLine = {
  label: string
  name: string | undefined
  rows: string[]
  map: MapTarget | null
}

type Coords = { lat: number; lng: number }

// Whether an entry locates a place precisely enough to send someone to. The
// one signal separating a place from a name: a `#uri` entry and a legacy
// name-only entry both reduce to a bare name, and nothing about that name
// says it is somewhere you can go.
//
// A country alone is the exception. `country` is the address variant's one
// *required* field, so `{country: 'SE'}` is the minimal valid entry — and a
// map search for a nation is not directions to anything. Anything beside it
// gives the search something to find, a venue name included, so only the
// bare country is withheld.
function isPostal(l: EventLocation): boolean {
  if (l.street || l.locality || l.postalCode || l.region) return true
  return Boolean(l.country && l.name)
}

// The coordinate an entry can actually be sent to a map with. Gated on
// coordPair as well as on range, so an unsendable coordinate is treated as no
// coordinate the whole way through — otherwise a line could be classified as
// a pin here and then fall back, in mapHref, to a text search of a label this
// module decided was not an address.
//
// Named for what it adds rather than `plottable`: points.ts already has a
// `plottableCoords` in this directory, and that one answers the renderer's
// question (will maplibre take it) rather than a URL's.
function sendableCoords(l: EventLocation): Coords | null {
  const coords = locationCoords(l)
  if (!coords) return null
  if (!usableCoords(coords.lat, coords.lng)) return null
  return coordPair(coords.lat, coords.lng) === null ? null : coords
}

// How far apart two coordinates can be and still be one place: 10 m, the
// resolution the map groups its markers at. A venue's records repeat its
// coordinate but not always from the same geocoder — c-base in Berlin
// publishes two spellings metres apart — and that is agreement, not a
// contradiction.
const SPOT_TOLERANCE_KM = 0.01

// How many *distinct* spellings of one place this will consider.
// `locations[]` comes off a record published by any repo on the network and
// is capped nowhere, so the pairwise comparison below needs a bound — and
// more than a handful of different coordinates for one place is not a record
// worth taking a pin from anyway, which is what refusing above the cap says.
//
// Distinct, like the fold counts hosts by label: a record that repeats one
// coordinate a dozen times is naming one place, and the question the cap
// bounds is how many different answers there are to check.
const MAX_SPOTS = 8

// The one spot a set of coordinates agrees on, or null.
//
// Measured, not gridded: the map's pinKey rounds to a fixed grid, which is
// right for grouping markers but wrong for asking whether two coordinates
// agree — a pair 2 mm apart that straddles a cell boundary lands in
// different cells and would read as the record contradicting itself, which
// costs the line its pin.
//
// Every pair, and nothing cleverer. The two shortcuts are both wrong:
//
//   - Each spot against the first: "within 10 m" does not chain, so three
//     spellings each 9 m from the next span 18 m — and which of them
//     `spots[0]` is would be record order deciding whether the record agrees
//     with itself.
//   - The set's bounding box, in one pass: min/max longitude wraps at ±180,
//     so spellings at `179.99999` and `-179.99999` give a box two metres
//     wide that a third coordinate half a world away sits inside unseen. A
//     confident pin, from a record that plainly disagrees with itself.
//
// Pairwise haversine has neither problem — it is exact and symmetric, and
// periodic in Δlng, so a venue on the date line needs no special case. Each
// unordered pair once, which symmetry and `d(a, a) = 0` make equivalent to
// comparing them all: 28 comparisons at the cap rather than 64.
function soleSpot(spots: Coords[]): Coords | null {
  const distinct = new Map<string, Coords>()
  for (const spot of spots) {
    // Keyed through coordParam, the precision this module actually sends at,
    // so the cap counts distinct *answers*. Keyed on the raw floats it
    // counted spellings instead, and nine entries agreeing to eight decimal
    // places — one single coordinate as far as any href is concerned — blew
    // a cap meant for a record that cannot make up its mind.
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

// A line under construction. `spots` is every coordinate the record attaches
// to this line, *pooled* rather than resolved — the three steps below only
// ever add to it, and soleSpot runs once at the end over the whole pool.
//
// That is what makes the steps independent. Resolving at each step meant each
// one had to be told what the earlier ones concluded, which took a set of
// "contested" labels threaded through all three — and it got the answer
// wrong twice over: collapsing the fold's pool to one representative let the
// dedup chain off it (three spellings spanning 18 m could pin the middle one,
// which soleSpot exists to refuse), and MAX_SPOTS bounded each vote rather
// than each place, so eleven spellings of one venue still produced a pin.
// Pooling makes both unstateable: there is one pool per line and one vote
// over it.
type Draft = {
  label: string
  name?: string
  rows: string[]
  postal: boolean
  spots: Coords[]
}

// The lines one event's `locations[]` renders, in record order, each with the
// map destination it opens — or null where it is not an address.
//
// This is a projection, not a map(), because `locations[]` is not one entry
// per place. The lexicon's address and geo members are separate union
// variants and toLocations() flattens both into the same flat shape, so the
// ordinary record is *two* entries for one venue: the street in one, the
// coordinate in the other. Rendering them one-for-one gives the viewer a real
// address and then a second line that is either empty or a bare repeat of the
// venue name — and the line that matters has no coordinate while the record
// plainly has one.
//
// So: fold the record's geo half into the address line it belongs to, and
// only when it is unambiguous which line that is. The two cases are
//
//   1. A *named* geo entry, which arrives as a line whose whole label is the
//      venue name. Its coordinate goes to the entry carrying the same name
//      and more besides, and the bare repeat is dropped. Named by the
//      publisher, so this is the record saying which line it belongs to —
//      but only when it says it once: one host for the name, and one spot
//      among everything repeating it.
//   2. An *unnamed* geo entry, which renders nothing at all. Its coordinate
//      goes to the single line that renders — and only then. An aggregator
//      repo can publish a record naming two venues, and lending one venue's
//      coordinate to the other's address line would open the wrong building
//      with no sign anything is wrong, since a coordinate replaces the
//      address text in the href entirely.
//
// Both cases refuse to guess the same way, because the cost of guessing
// wrong is the same: a confident pin on the wrong building. Anything that
// does not fit keeps the address text it had, which is at worst what the page
// showed before this existed.
//
// Three steps below build the lines and *pool* the coordinates the record
// attaches to each; the vote on whether a pool agrees happens once, here, at
// the end. See Draft for why that ordering is the whole design.
export function addressLines(locations: EventLocation[]): AddressLine[] {
  const { drafts, loose } = toDrafts(locations)
  const lines = dedupeByLabel(foldNamedGeo(drafts))

  // Case 2, after the fold and the dedup and not before them: a record that
  // repeats its address renders one line, and it should still get the one
  // coordinate the record carries.
  //
  // One line, and one line only. Counting just the *addresses* is the
  // tempting loosening and it is wrong: a bare name is equally what a second
  // venue named without an address looks like, and the two are
  // indistinguishable once toLocations() has dropped the `$type`. That
  // reading pins the first venue's address at the second's coordinate, which
  // is the wrong-building failure this gate exists for. So a record that
  // mentions anything else alongside its address keeps the address and
  // searches for it — the same trade the rest of this function makes.
  //
  // `postal` is deliberately not part of this gate; the return below is the
  // only place it belongs. It answers "is this text worth searching for" —
  // "Jitsi" and "SE" are not — which says nothing about a coordinate. A
  // coordinate is exact, so a line the record associates one with gets a pin
  // whatever its text precision.
  //
  // Added to the pool, not assigned: a loose coordinate that disagrees with
  // what the line already holds has to be able to *contest* it, not just
  // fill a gap. `loose.length` is checked only to skip the push — every
  // record in the corpus names its geo entry, so `loose` is empty on all of
  // them.
  if (loose.length > 0 && lines.length === 1) lines[0].spots.push(...loose)

  // The one vote, over each line's whole pool. The heading is trimmed-or-
  // absent where the fold's `name` is verbatim: the fold compares it against
  // labels the record wrote, but a whitespace-only name would print as an
  // empty bold line.
  return lines.map(({ label, name, rows, postal, spots }) => {
    const spot = soleSpot(spots)
    const line = { label, name: name?.trim() || undefined, rows }
    if (spot) {
      return { ...line, map: { label, lat: spot.lat, lng: spot.lng } }
    }
    return { ...line, map: postal ? { label } : null }
  })
}

// The place the event page's heading line names, beside the date and the
// time, and the map it opens (VEN-1055).
//
// The record's own location, not the publisher's venue. Those are two
// different places and the line showed the wrong one: a VenueCMS site
// publishing through the shared venuecms.com identity put "FRIM" — the site
// that listed the event — where a reader scanning the heading wants the room
// they are walking into, and the room's name appeared only in the address
// block further down. The publisher now reads as the credit below the title
// ("Event listed by FRIM via VenueCMS"), so this line is free to answer
// "where".
//
// A projection of addressLines rather than of `locations[]`, for the reason
// locatorTargets was: the fold has already decided which lines there are and
// which coordinate each can honestly claim, so "the first place this record
// names" is a question with an answer here. The `map` comes with the name, so
// the heading and the block's [ map ] link cannot send a viewer to two
// different places.
//
// The first named line, which is record order — the same order the address
// block prints them in, so the heading names the place a reader meets first
// rather than the one that happens to have a coordinate. A named line with
// no map (a virtual event's `#uri` entry, which reduces to a bare name)
// therefore prints unlinked even when a later line is mappable: naming the
// second place up here while the block leads with the first would be a
// worse answer than a name without a link.
//
// The one shape that gets out of step is a record whose *first* line is
// unnamed and whose second names somewhere else — an unnamed Berlin street
// followed by Fylkingen in Stockholm puts Stockholm on the heading over a
// block led by Berlin. There is no rule that fixes it without costing the
// case it is indistinguishable from: the same skip is what makes a record
// that writes its address twice, once bare and once under its venue's name,
// read "c-base" up here. So the skip stays, and a record that locates one
// event in two cities is left half-right rather than every two-entry record
// being left nameless.
//
// `fallbackName` is the sidecar's venue, which is what this line used to
// show unconditionally, and it now backfills one case only: a record that
// shows no address at all. There the facts column below has no place in it
// either, so crediting the publisher up here is the page's only answer to
// "where" and it beats a bare date.
//
// Specifically `lines.length === 0`, and not "no line carries a name" —
// which is the looser gate this shipped with first and is the bug VEN-1055
// is about. A record locating its event by address alone (`{ street:
// 'Rungestrasse 20', locality: 'Berlin' }`) has a place, just no name for
// it, and the looser gate printed "FRIM" beside the time while the block
// below printed the Berlin street: the publisher presented as the location,
// contradicted by the same page. With no name to show, this line stands
// aside and lets the address carry it.
//
// The *raw* sidecar name, deliberately — not the one eventVenueLine has
// already collapsed, which is null whenever the account label matches it.
// Feeding that in would leave the line empty for a venue publishing its own
// events under its own name, which is the commonest shape in the corpus and
// the one case where the fallback is most obviously right. Trimmed here, the
// way addressLines trims the names it returns, so a whitespace-only sidecar
// value cannot print as a blank place.
//
// The fallback never carries a map. A record with no address lines can still
// hold a loose coordinate — addressLines lends one to a sole line, and this
// name is not that line. It is the publisher's venue: the site that listed
// the event, which is a promoter as often as a building. Pinning "FRIM" to a
// coordinate this record happens to carry would claim FRIM is that spot,
// from a page that has nothing saying so.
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

// Step 1: the entries that have something to show, and the coordinates that
// do not. A coordinate-only entry is not a line — it is a coordinate for the
// line beside it (case 2 above).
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

    // Emptiness asked of what the line would *print*, not of the joined
    // label. addressText joins its fields verbatim and with ", ", so an entry
    // holding nothing but whitespace still comes back truthy — `{street: ' '}`
    // as `" "`, and `{locality: ' ', postalCode: ' '}` as `" ,  "`, which
    // survives even a trim because the separator is not whitespace. Neither
    // locates anything: addressRows trims every field before its own
    // emptiness check, so the line would render with no name and no rows — a
    // visibly empty block whose `[ map ]` link searches a space.
    //
    // Counting it as a line also costs the heading, which stands aside for
    // any line at all on the reading that a line means the address is
    // carrying the place. Here there is no address to carry it, and the
    // publisher fallback is the page's only answer to "where".
    //
    // `l.name` is the other field addressText reads, so it is checked beside
    // the rows — a name-only entry is a line (`{name: 'Jitsi'}` has no rows
    // and still names somewhere). Trimmed for the test only; the draft keeps
    // the name verbatim, which is what foldNamedGeo compares against the
    // labels the record wrote.
    //
    // The coordinate still goes to the loose pool, exactly as it does for an
    // entry with no address text whatsoever. A record can write a blank
    // address beside a real geo entry, and that coordinate belongs to
    // whatever line the record does name.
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

// Step 2 (case 1): a named geo entry's coordinates go to the address line of
// the same name, and the bare repeat is dropped — it reads nothing the
// address does not.
//
// Indexed by name in one pass rather than re-scanned per name: `locations[]`
// comes off a record published by any repo on the network, with no cap on its
// length, and this runs inside the event page's server render. Insertion
// order is record order, so the fold still runs over the names in the order
// the record names them. Keyed case-insensitively, the way the tag and venue
// palettes key their colours — the two halves of one record are written by
// hand often enough that `Fylkingen` and `fylkingen` turn up in one, and
// failing to fold them renders a duplicate line holding the only pin while
// the full address drops to a text search.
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
    // A line whose whole label is the venue name is the shape the lexicon's
    // geo member takes once flattened.
    if (draft.label === name) group.repeats.push(draft)
    else group.hosts.push(draft)
  }
  const folded = new Set<Draft>()
  for (const { repeats, hosts } of byName.values()) {
    if (repeats.length === 0) continue
    // Exactly one line gives this name an address. With none, the record only
    // ever names its venue and those are the only lines it has; with two,
    // there is nothing saying which of them the coordinates belong to, so the
    // bare line stays a line of its own.
    //
    // Counted by distinct *label*, not by entry: a record that merely repeats
    // its address entry names one place, and counting the copies would refuse
    // the fold and leave the full address on a text search while a line
    // reading nothing but the venue name carried the real pin. The first copy
    // is the one the dedup keeps, so it is the one that takes them.
    if (new Set(hosts.map((d) => d.label)).size !== 1) continue
    const [host] = hosts
    for (const repeat of repeats) {
      host.spots.push(...repeat.spots)
      folded.add(repeat)
    }
  }
  return drafts.filter((d) => !folded.has(d))
}

// Step 3 (case 2's prerequisite): two entries that read identically are one
// place as far as the viewer can tell, and they would also collide as React
// keys in the list this returns. The surviving line pools their coordinates
// and their address-ness — whether this text is an address belongs to the
// place, not to whichever copy the record happened to write first.
//
// The display split too, since VEN-1044: a label can be written two ways —
// everything crammed into `name`, or a name with the address in its own
// fields — and only the second yields rows for the stacked block. Both
// fields move together, never grafted: a later copy's rows under an earlier
// copy's heading would print a mixture no single entry wrote.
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
// coordParam is the repo's one answer to "a coordinate shortened for a URL" —
// the same 4 decimal places the geo filter params and the saved region use,
// documented there as enough to place a venue to ~10 m. Which is the same
// 10 m SPOT_TOLERANCE_KM calls one place, so this module sends a coordinate
// no more precisely than it distinguishes one. It also sidesteps a hazard a
// longer form has: `Number#toString` switches to exponent notation below
// 1e-6, and `?query=1e-7,18.0598` is not a coordinate either provider
// parses — at 4 decimals nothing in range can reach it.
//
// Two gates on the way out. Finiteness, because usableCoords answers `true`
// for NaN — every comparison against it is false, the bounds included — and
// a NaN would replace the address text with `query=NaN,NaN`. Then
// usableCoords on the *rounded* pair, because rounding can rebuild exactly
// the 0,0 sentinel it rejected upstream: a coordinate within ~5 m of Null
// Island lands on it.
function coordPair(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const [la, ln] = [coordParam(lat), coordParam(lng)]
  return usableCoords(la, ln) ? `${la},${ln}` : null
}

// The href for a target on a given platform. Every branch builds the URL from
// encoded parts, so the record's text is data here and never syntax.
//
// https on all three, and deliberately not Android's `geo:` URI. `geo:` is
// the most literal reading of "open your map program" — it hands off to
// whichever one the device has, Organic Maps included — but an in-app browser
// has no handler registered for it and answers ERR_UNKNOWN_URL_SCHEME, which
// replaces the event page with an error. Events get shared into exactly those
// browsers. A long-press also copies whatever the href is, and a `geo:` URI
// is useless pasted anywhere, which is the workaround this issue set out to
// replace. Google Maps for Android claims google.com/maps as a verified app
// link, so the https URL still opens the app — and degrades to a working web
// page instead of an error when there is nothing to open it.
export function mapHref(target: MapTarget, platform: MapPlatform): string {
  const { label, lat, lng } = target
  const ll = lat !== undefined && lng !== undefined ? coordPair(lat, lng) : null
  // maps.apple.com is a universal link: iOS opens the Maps app, and it needs
  // no URL scheme that could be unregistered. With `ll` fixing the point,
  // `q` is read as that pin's label rather than as a search term, which is
  // exactly the split we have — exact coordinate, human name.
  if (platform === 'apple') {
    const q = `q=${encodeURIComponent(label)}`
    return ll
      ? `https://maps.apple.com/?${q}&ll=${ll}`
      : `https://maps.apple.com/?${q}`
  }
  // Google's documented Maps URL API — a place view with a Directions button
  // one click away, and the Google Maps app on a phone that has it. The
  // coordinate wins when we have one; it is a pin rather than a search that
  // can resolve to the wrong Main Street.
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ll ?? label)}`
}

// Which map program this device has, from the user agent.
//
// Pure over its two inputs so the UA zoo is testable without a browser.
// Taken apart rather than guessed at:
//   - iPhone/iPad/iPod names every iOS browser, including Chrome (CriOS) and
//     Firefox (FxiOS), which are WebKit with their own token appended.
//   - iPadOS 13+ ships a desktop Safari UA that says `Macintosh` and nothing
//     else; touch points are what separates it from a Mac, and a Mac is a
//     desktop, which the issue wants on Google Maps.
//   - Android is checked after both, because an Android UA also says `Linux`
//     but never `iPhone`, while nothing non-Apple says `Macintosh`.
//
// 'android' and 'web' share a destination (see mapHref). They stay separate
// because they do not share a *target*: a new tab is right for a desktop and
// is left behind empty by a phone that hands the link to an app.
export function detectMapPlatform(
  userAgent: string,
  maxTouchPoints: number,
): MapPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'apple'
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'apple'
  if (/Android/i.test(userAgent)) return 'android'
  return 'web'
}

// Whether following this link should open a new tab. The other half of the
// destination decision, kept beside mapHref so both halves are in one place
// and testable without rendering anything.
//
// A desktop only, where the destination really is a web page and the event
// page should survive it. Both phone platforms hand the navigation to an app
// instead — iOS through the maps.apple.com universal link, Android through
// Google Maps' verified google.com/maps app link — so a tab opened for one is
// a tab the viewer comes back to empty. `null`, the pre-hydration answer, is
// false for the same reason: it is every device at once, and a phone must not
// be mistaken for a desktop here.
export function opensInNewTab(platform: MapPlatform | null): boolean {
  return platform === 'web'
}

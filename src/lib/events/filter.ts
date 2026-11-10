import { cleanParam, numberParam } from '#/lib/search'
import {
  locationText,
  queryTokens,
  tokenize,
  tokensMatchPrefixes,
} from './text'
import type { EventFilters, EventLocation, LeanEvent } from './types'

export const DEFAULT_RADIUS_KM = 50
// Exported so the grid index derives its bounding boxes from the same sphere
// haversineKm measures on — a covering computed against a different radius
// would be short by the difference, and lose matches at the boundary.
export const EARTH_RADIUS_KM = 6371

// More than anyone picks by hand: the bound is for a URL anyone can write, whose
// list ends up as a query parameter.
const MAX_TAG_FILTERS = 50

// The selected tags off a URL: one value (every link written before tags were
// multi-select), or several. Deduped the way tags are stored, lowercased, with
// the first spelling kept. Nothing selected is undefined rather than [], so an
// unfiltered URL stays clean and truthiness keeps meaning "is filtering".
export function tagParam(value: unknown): string[] | undefined {
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of Array.isArray(value) ? value : [value]) {
    const tag = cleanParam(entry)
    if (!tag || seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    out.push(tag)
    if (out.length === MAX_TAG_FILTERS) break
  }
  return out.length > 0 ? out : undefined
}

// The selection after pressing a tag: added if it wasn't selected, removed if it
// was.
export function toggleTag(
  selected: readonly string[] | undefined,
  tag: string,
): string[] | undefined {
  const current = selected ?? []
  const key = tag.trim().toLowerCase()
  const rest = current.filter((t) => t.trim().toLowerCase() !== key)
  return tagParam(rest.length === current.length ? [...current, tag] : rest)
}

// Every key the location occupies in a filter set — which is also every
// param name a URL written before VEN-1085 spread it across. `radius` among
// them: it sizes a location, so on its own it is a number nothing applies.
export const LOCATION_FILTER_KEYS = ['lat', 'lng', 'radius', 'city'] as const

// The filters a URL is allowed to carry: what the viewer was looking *for*.
// Where they were looking is not among them (VEN-1085) — coordinates in a
// query string are a home address in every link that gets shared, and the
// viewer's own device is the only place the app keeps them (see
// location-selection.ts). This is every feed route's validateSearch, which is
// what makes the geo params unreadable from a URL rather than merely unwritten
// by our own navigations.
export function toUrlFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: tagParam(data.tag),
    artist: cleanParam(data.artist),
  }
}

// The whole filter set a feed read takes, URL half plus location, and the
// normalizer for the server fn — which receives the location in its own RPC
// payload, where it is nobody's to share. It lives here (not in functions.ts)
// so client code can import it without dragging the redis store into the
// browser bundle — see client-safe-imports.test.ts.
export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return {
    ...toUrlFilters(data),
    lat: numberParam(data.lat),
    lng: numberParam(data.lng),
    radius: numberParam(data.radius),
    city: cleanParam(data.city),
  }
}

// Whether any filter is narrowing the feed. Shared so the filter bar, the
// result summary, and the empty-state copy can't disagree about what
// "filtered" means. Geo counts as active once both coordinates are present —
// `city` alone is a label for them, and `radius` alone does nothing.
export function hasActiveFilters(f: EventFilters): boolean {
  return Boolean(
    f.q ||
    f.location ||
    f.mode ||
    f.tag ||
    f.artist ||
    f.city ||
    (f.lat !== undefined && f.lng !== undefined),
  )
}

// Whether a URL asks for a filtered feed. `/` was All Events until For You took
// the landing slot (VEN-975), and links to `/?tag=drone` outlive the move. For
// You answers them for a signed-in viewer, but a signed-out one sees the hero
// there, so the link has to carry on to /events rather than land on a page that
// ignores it.
//
// Through toUrlFilters, so a legacy link's `?lat=`/`?city=` is not a filter
// here any more than it is anywhere else (VEN-1085): those params are read off
// nothing and scrubbed on arrival, so forwarding a viewer for them would send
// them to All Events to see exactly the unfiltered feed `/` already had.
//
// `unknown` on purpose: this reads the raw search of a URL anyone can type, on
// the highest-traffic path in the app, where throwing is not an option.
export function carriesFilterParams(search: unknown): boolean {
  if (typeof search !== 'object' || search === null) return false
  return hasActiveFilters(toUrlFilters(search as Record<string, unknown>))
}

// The radius actually applied, which is not always the one in the URL: the
// coordinates are the filter and the radius only sizes it, so a missing,
// zero, or negative value falls back instead of matching nothing. Shared so
// the radius the filter bar displays is the radius the feed used — reading
// `f.radius` directly for display labelled `?radius=0` as "within 0 km".
export function effectiveRadiusKm(f: EventFilters): number {
  return explicitRadiusKm(f) ?? DEFAULT_RADIUS_KM
}

// The radius the viewer actually set, or nothing — effectiveRadiusKm's
// question is "what size is the circle", this one's is "did they choose it",
// and the one predicate above answers both so the circle searched and the
// radius persisted can never disagree. What a location pick stores
// (location-selection.ts): persisting the default would freeze today's
// DEFAULT_RADIUS_KM into cookies that outlive any change to it.
export function explicitRadiusKm(f: EventFilters): number | undefined {
  return f.radius !== undefined && f.radius > 0 ? f.radius : undefined
}

// Whether the filters hold a full coordinate pair — the gate for everything
// that needs a circle to exist (the radius picker, the "within N km"
// summary, the SQL geo clause), narrower than hasLocationParams, which also
// counts a bare city label. One home so those surfaces can't drift on what
// "located" means; a type predicate, so the sites that go on to read the
// pair keep their narrowing from the same gate.
export function hasGeoCoords(
  f: EventFilters,
): f is EventFilters & { lat: number; lng: number } {
  return f.lat !== undefined && f.lng !== undefined
}

// What the radius picker offers, beside the location it sizes in the top bar.
export const RADIUS_OPTIONS = [10, 25, 50, 100, 250]

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a))
}

// What the store and the map accept as a coordinate string: plain decimal with an
// optional exponent — the grammar Number() and a SQL ::float8 cast agree on —
// minus the exotica Number() alone would admit ('0x1A', 'Infinity'). Kept as
// pattern source because the pg reader embeds it in a POSIX `~` match; the
// constructs used (anchors, space/tab, bracket classes, bounded repeats)
// mean the same in both engines — \s deliberately does NOT appear, because
// JS folds Unicode whitespace where a C-locale Postgres folds ASCII only.
//
// The digit counts are bounded so every accepted string casts to float8
// without overflow OR underflow: ≤60 mantissa digits with a ≤2-digit
// exponent keeps the magnitude inside [1e-160, 1e160], well within float8's
// normal range — where the unbounded grammar admitted '1e999' (float8
// overflow), '1e-999' (float8 underflow *error* in pg, a finite 0 to JS),
// and '1e200000' (overflows even ::numeric), each of which aborted the
// statement the guard exists to protect. Absurdly generous for coordinates
// measured in degrees; past the bounds a value reads as coordinate-less.
// Gate and regex live together so the SQL geo filter and the map cannot drift
// apart.
export const FINITE_NUMBER_RE = String.raw`^[ \t]*[+-]?([0-9]{1,60}(\.[0-9]{0,60})?|\.[0-9]{1,60})([eE][+-]?[0-9]{1,2})?[ \t]*$`
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

// One location entry's coordinates, or null when it carries none that
// parse. Exported so the map projection reads coordinates off a record by
// exactly the same rule the geo filter does (see lib/map/points.ts, which
// adds the range checks a renderer needs on top).
export function locationCoords(
  l: EventLocation,
): { lat: number; lng: number } | null {
  if (!l.latitude || !l.longitude) return null
  if (!FINITE_NUMBER.test(l.latitude) || !FINITE_NUMBER.test(l.longitude))
    return null
  const lat = Number(l.latitude)
  const lng = Number(l.longitude)
  // Redundant under the bounded grammar (every accepted string parses
  // finite), kept as the belt in case the regex and this gate ever drift.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

export type FacetKind = 'location' | 'tag' | 'artist' | 'city'

export const FACET_KINDS: readonly FacetKind[] = [
  'location',
  'tag',
  'artist',
  'city',
]

// One selectable value in a type-ahead facet picker. `count` is how many of
// the scanned events carry the value; cities also carry the coordinates the
// geo filter needs.
export type FacetOption = {
  value: string
  count: number
  lat?: number
  lng?: number
}

// Coordinates are stored at fixed precision — enough to place a venue to
// ~10 m, and stable enough that a selected city can be recognized again from
// the coordinates alone, which is what lets the radius picker and the city
// list compare a stored pick against the one in force.
export function coordParam(n: number): number {
  return Number(n.toFixed(4))
}

// The one answer to "can these coordinates be used as a location": inside
// WGS84 bounds (maplibre throws outside them) and not the 0,0
// missing-coordinate sentinel, whose plot drags a viewport into the
// Atlantic. Shared by the map's plotting gate and the saved-region parser
// so the two can't disagree about what a usable point is.
export function usableCoords(lat: number, lng: number): boolean {
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false
  return !(lat === 0 && lng === 0)
}

// The geo filter triple as every feed read takes it: the one shape for
// "where", so the store's restore, the welcome screen's region step and the
// map's own grant cannot drift in what they produce. `city` is the display
// label travelling with the coordinates; omitted (geolocation has no name),
// the explicit undefined clears any stale label on merge.
export function geoFilterPatch(
  lat: number,
  lng: number,
  city?: string,
): { lat: number; lng: number; city: string | undefined } {
  return { lat: coordParam(lat), lng: coordParam(lng), city }
}

// geoFilterPatch's clear-side counterpart: the patch a location clear makes
// to the filters, which every control that drops one reports, so none can
// forget a key. It is not a URL patch — the keys live in the store
// (VEN-1085), and urlFilterPatch is what keeps them out of a navigate — but
// it is still the change the filters undergo, and that is what an
// `events filtered` report is about.
export function geoClearPatch(): {
  lat: undefined
  lng: undefined
  radius: undefined
  city: undefined
} {
  return { lat: undefined, lng: undefined, radius: undefined, city: undefined }
}

// What a navigate may take out of a filter patch: everything the URL owns.
// The location is not among it, so a patch of the location alone leaves
// nothing to navigate to — the store write has already changed the filters,
// and the subscription to it is what tells the page (see useLocatedFilters).
//
// The gate that matters is validateSearch, which would drop these keys on the
// way in regardless; this is the half that keeps them from being *written*,
// so a geo patch cannot put a coordinate in the address bar for the length of
// one navigation.
export function urlFilterPatch(
  patch: Partial<EventFilters>,
): Partial<EventFilters> {
  const kept: Partial<EventFilters> = {}
  for (const [key, value] of Object.entries(patch)) {
    if ((LOCATION_FILTER_KEYS as readonly string[]).includes(key)) continue
    Object.assign(kept, { [key]: value })
  }
  return kept
}

export const NEAR_ME_LABEL = 'Near Me'

// What the top bar's location control says. Coordinates with no city name are
// geolocation: geoFilterPatch only names a city that was picked.
export function cityFilterLabel(f: EventFilters): string {
  if (f.city) return f.city
  return hasGeoCoords(f) ? NEAR_ME_LABEL : 'Anywhere'
}

// Where a location picked in the top bar is searched: the feed being looked at
// if this page has one, otherwise all events. Signed out `/` has no feed to
// filter, and its loader would redirect there anyway.
export function cityFilterRoute(
  pathname: string,
  signedIn: boolean,
): '/' | '/events' | '/map' {
  if (pathname === '/map') return '/map'
  return pathname === '/' && signedIn ? '/' : '/events'
}

// The identity of a city name, for deciding whether two options are the same
// city. Folded through tokenize, because that is what decided they both match
// the query: lowercasing alone calls "Malmö" and "Malmo" different cities, so
// a curated city and the store's ASCII spelling of it would both be listed,
// on two different centres.
export function cityKey(value: string): string {
  const folded = tokenize(value).join(' ')
  // tokenize keeps only ASCII letters and digits, so a name written entirely
  // in another script ("Москва", "東京") folds to nothing — and every such
  // name would then key as the same city. Those fall back to the name itself,
  // case-folded, which at least keeps them apart.
  return folded || value.trim().toLowerCase()
}

type CityAgg = { name: string; latSum: number; lngSum: number; n: number }

// Cities with coordinates, aggregated across events: an event's locality and
// its coordinates often live in separate location entries, so each locality
// falls back to the first coordinates found anywhere on the event.
function collectCities(events: LeanEvent[]): Map<string, CityAgg> {
  const cityAgg = new Map<string, CityAgg>()
  for (const e of events) {
    const eventCoords = e.locations.map(locationCoords).find(Boolean) ?? null
    const seenLocalities = new Set<string>()
    for (const l of e.locations) {
      const c = locationCoords(l) ?? eventCoords
      if (!l.locality || !c) continue
      const key = l.locality.toLowerCase()
      if (seenLocalities.has(key)) continue
      seenLocalities.add(key)
      const agg = cityAgg.get(key) ?? {
        name: l.locality,
        latSum: 0,
        lngSum: 0,
        n: 0,
      }
      agg.latSum += c.lat
      agg.lngSum += c.lng
      agg.n += 1
      cityAgg.set(key, agg)
    }
  }
  return cityAgg
}

// Same as-you-type semantics as event search (tokensMatchPrefixes), applied
// to one facet value.
function valueMatches(value: string, qTokens: string[]): boolean {
  return tokensMatchPrefixes(tokenize(value), qTokens)
}

// One facet value against a typed query — the as-you-type predicate below,
// and the one the store's own facet scan applies, for a caller holding a
// single value rather than a list. Exported so a merged picker list can
// re-apply it to options that were matched against an earlier keystroke.
export function facetValueMatches(value: string, q: string): boolean {
  return valueMatches(value, queryTokens(q))
}

// The values an event contributes to a non-city facet. Locations go through
// locationText so the picker offers exactly the fields the location filter
// matches against.
function facetValuesOf(e: LeanEvent, facet: FacetKind): string[] {
  if (facet === 'location') return e.locations.flatMap(locationText)
  if (facet === 'tag') return e.tags
  return (e.artists ?? []).map((a) => a.name)
}

// Bounded top-N facet values from a candidate set of events, for the
// searchable filter pickers. Values are deduped case-insensitively (first
// spelling seen wins), counted per event, and ranked by count so the most
// common matches surface first regardless of how many values exist overall.
export function collectFacetOptions(
  events: LeanEvent[],
  facet: FacetKind,
  q: string,
  limit: number,
): FacetOption[] {
  const qTokens = queryTokens(q)
  const options: FacetOption[] = []
  if (facet === 'city') {
    for (const agg of collectCities(events).values()) {
      if (!valueMatches(agg.name, qTokens)) continue
      options.push({
        value: agg.name,
        count: agg.n,
        lat: agg.latSum / agg.n,
        lng: agg.lngSum / agg.n,
      })
    }
  } else {
    const counts = new Map<string, { value: string; count: number }>()
    for (const e of events) {
      // Dedupe case-insensitively per event so each event counts a value
      // at most once, regardless of how many fields repeat it.
      const seen = new Set<string>()
      for (const v of facetValuesOf(e, facet)) {
        const key = v.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const entry = counts.get(key) ?? { value: v, count: 0 }
        entry.count += 1
        counts.set(key, entry)
      }
    }
    for (const entry of counts.values()) {
      if (!valueMatches(entry.value, qTokens)) continue
      options.push(entry)
    }
  }
  return options
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, limit)
}

// There was a FacetsState here, three-valued because the filter bar's tag and
// artist pickers had to hold their shape while the page's first read was in
// flight — late-arriving pill controls pushed the feed down most of a screen
// on a phone. VEN-1081 removed the pickers in favour of the text box, which
// searches tags and artist names already, so the bar no longer depends on the
// page's total and that whole state went with them.

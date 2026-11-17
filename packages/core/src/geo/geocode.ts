import { geocodedPlaceSchema } from '@atoll/contracts'
import { GEOCODE_RESULTS_MAX } from '@atoll/contracts/primitives'
import { BRAND_NAME } from '../brand.ts'
import { cache } from '../cache.ts'
import { appUrl, opencageApiKey } from '../config.ts'
import { GeocodeUnavailableError } from '../errors.ts'
import { isObject } from '../utils.ts'
import type { GeocodeResult, GeocodedPlace } from '@atoll/contracts'

// Turning the address a viewer typed into a coordinate, so a composed event
// has a pin rather than a line of text (VEN-1143).
//
// Two providers, chosen by whether a key is configured. Nominatim is the free
// one and the default; OpenCage takes over wherever `OPENCAGE_API_KEY` is set.
//
// What this module owes Nominatim, whose usage policy is the strict one: an
// identifying User-Agent on every request, and one request per press of the
// compose form's button — it forbids autocomplete outright, so there is no
// per-keystroke path to this function at all. The read-through cache below
// keeps a repeated address from being a repeated request, which is cheap here
// because a geocoder's answer is the same for every viewer.
//
// What it does *not* do is bound the rate across viewers: the entries are
// shared but the 1 req/s the policy asks for is not enforced anywhere, and a
// deployment busy enough to matter is one that should be configuring an
// OpenCage key rather than leaning harder on a free service.

// A fetch with the headers Nominatim requires. The backfill's FetchLike takes
// no headers, so this is its own narrow structural slice rather than a widening
// of that one.
export type GeocodeFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

// What a lookup may cost. A viewer is watching a spinner inside a modal, and
// both providers answer in a few hundred milliseconds when they answer at all.
const TIMEOUT_MS = 5_000

const liveFetch: GeocodeFetch = (url, init) => globalThis.fetch(url, init)

/**
 * Nominatim requires a User-Agent that identifies the application and offers a
 * way to reach whoever runs it; a request without one is refused, and a
 * generic one is how a deployment gets blocked for someone else's traffic.
 * The deployment's own origin is the contact — it is what `appUrl` already is
 * for every other outbound identity this app carries.
 */
function userAgent(): string {
  const origin = appUrl()
  return origin ? `${BRAND_NAME} (+${origin})` : BRAND_NAME
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.trim() || undefined
}

/** The first of these component keys the provider actually wrote. */
function firstOf(
  components: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = text(components[key])
    if (value) return value
  }
  return undefined
}

// A town has as many names in a geocoder's output as there are kinds of
// settlement, and only one of them is set. Ordered largest first, so a city
// that also names a district is read as the city.
const LOCALITY_KEYS = [
  'city',
  'town',
  'village',
  'municipality',
  'suburb',
  'hamlet',
] as const

const REGION_KEYS = ['state', 'county', 'region', 'province'] as const

// Every key either provider uses for the thing you walk along.
const ROAD_KEYS = ['road', 'pedestrian', 'footway', 'path'] as const

/**
 * The street line, in the order the provider itself wrote it.
 *
 * Which way round it goes is a local convention — "2 Main Street" in the US,
 * "Hauptstraße 2" in Germany — and neither provider labels the number with
 * one. Both do format the whole address themselves though, so the order is
 * read off that: the two parts joined the way the formatted line already joins
 * them, and road-then-number (the commoner of the two) when it joins them
 * neither way.
 *
 * Matched as the whole pair rather than by comparing where each part appears.
 * A house number is one or two digits and a venue name routinely holds the same
 * ones — `Bar 25, Holzmarktstraße 25` has a "25" before the road, and the
 * position test read that as a street that leads with its number.
 */
function streetLine(
  label: string,
  road: string | undefined,
  house: string | undefined,
): string | undefined {
  if (!road) return house
  if (!house) return road
  return label.includes(`${house} ${road}`)
    ? `${house} ${road}`
    : `${road} ${house}`
}

/**
 * A two-letter country code where the provider gave one, upper-cased.
 *
 * The lexicon's address variant means `country` as the code — it is the one
 * field it makes required — and the full name is only a fallback for an answer
 * that omits the code. Length-checked rather than trusted: both providers
 * document a two-letter code and both have been seen to answer with a name.
 */
function countryCode(components: Record<string, unknown>): string | undefined {
  const code = text(components.country_code)
  if (code && code.length === 2) return code.toUpperCase()
  return text(components.country)
}

/** The leading chunk of a formatted address, which names the place itself. */
function leadingPart(label: string): string | undefined {
  return text(label.split(',')[0])
}

function placeFrom({
  label,
  name,
  latitude,
  longitude,
  components,
}: {
  label: string | undefined
  name: string | undefined
  latitude: string | undefined
  longitude: string | undefined
  components: Record<string, unknown>
}): GeocodedPlace | null {
  // An answer missing any of these is not a place: without coordinates there
  // is nothing to pin, and without a label there is nothing to show the viewer
  // before they pick it. The schema refuses an unusable coordinate pair on the
  // way back in, so that check is not repeated here.
  if (!label || !latitude || !longitude) return null
  return {
    label,
    name: name ?? leadingPart(label),
    latitude,
    longitude,
    street: streetLine(
      label,
      firstOf(components, ROAD_KEYS),
      text(components.house_number),
    ),
    locality: firstOf(components, LOCALITY_KEYS),
    region: firstOf(components, REGION_KEYS),
    country: countryCode(components),
    postalCode: text(components.postcode),
  }
}

function nominatimPlace(raw: unknown): GeocodedPlace | null {
  if (!isObject(raw)) return null
  return placeFrom({
    label: text(raw.display_name),
    name: text(raw.name),
    // Strings already, which is the form the lexicon publishes and stores.
    latitude: text(raw.lat),
    longitude: text(raw.lon),
    components: isObject(raw.address) ? raw.address : {},
  })
}

function nominatimPlaces(body: unknown): GeocodedPlace[] {
  if (!Array.isArray(body)) return []
  return body.map(nominatimPlace).filter((p): p is GeocodedPlace => p !== null)
}

/** A coordinate as a string, from a provider that answers with numbers. */
function coordText(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value)
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return String(value)
}

function opencagePlace(raw: unknown): GeocodedPlace | null {
  if (!isObject(raw)) return null
  const components = isObject(raw.components) ? raw.components : {}
  const geometry = isObject(raw.geometry) ? raw.geometry : {}
  // OpenCage names the component holding the place's own name in `_type`
  // rather than under a fixed key: a venue arrives as `components.venue` and a
  // road as `components.road`, with `_type` saying which.
  const kind = text(components._type)
  return placeFrom({
    label: text(raw.formatted),
    name: kind ? text(components[kind]) : undefined,
    latitude: coordText(geometry.lat),
    longitude: coordText(geometry.lng),
    components,
  })
}

function opencagePlaces(body: unknown): GeocodedPlace[] {
  if (!isObject(body) || !Array.isArray(body.results)) return []
  return body.results
    .map(opencagePlace)
    .filter((p): p is GeocodedPlace => p !== null)
}

type Provider = {
  /** Part of the cache key, so switching provider cannot serve the old one. */
  name: 'nominatim' | 'opencage'
  url: (query: string) => string
  headers: Record<string, string>
  parse: (body: unknown) => GeocodedPlace[]
}

function nominatimProvider(): Provider {
  return {
    name: 'nominatim',
    url: (query) =>
      `https://nominatim.openstreetmap.org/search?${new URLSearchParams({
        q: query,
        format: 'jsonv2',
        addressdetails: '1',
        limit: String(GEOCODE_RESULTS_MAX),
      })}`,
    headers: { 'user-agent': userAgent(), accept: 'application/json' },
    parse: nominatimPlaces,
  }
}

function opencageProvider(key: string): Provider {
  return {
    name: 'opencage',
    url: (query) =>
      `https://api.opencagedata.com/geocode/v1/json?${new URLSearchParams({
        q: query,
        key,
        limit: String(GEOCODE_RESULTS_MAX),
        // The annotations are a dozen extra blocks per result — sunrise times,
        // what3words — and nothing here reads one.
        no_annotations: '1',
      })}`,
    headers: { accept: 'application/json' },
    parse: opencagePlaces,
  }
}

/**
 * Which provider a lookup goes to: OpenCage wherever a key is configured, and
 * Nominatim everywhere else.
 *
 * Not a fallback chain. Asking the second provider when the first fails would
 * double the traffic a broken deployment sends a free service, and the failure
 * a viewer sees is the same either way.
 */
function provider(): Provider {
  const key = opencageApiKey()
  return key ? opencageProvider(key) : nominatimProvider()
}

async function lookup(
  query: string,
  fetchFn: GeocodeFetch,
): Promise<GeocodeResult> {
  const { url, headers, parse } = provider()
  let body: unknown
  try {
    const response = await fetchFn(url(query), {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new GeocodeUnavailableError(
        `the geocoder answered ${response.status}`,
      )
    }
    body = await response.json()
  } catch (error) {
    if (error instanceof GeocodeUnavailableError) throw error
    // A timeout, a DNS failure, a body that is not JSON. All one fact to the
    // caller — the lookup did not happen — and the cause is logged rather than
    // carried, since none of it is a viewer's to read.
    console.error('[geocode] lookup failed', error)
    throw new GeocodeUnavailableError('the geocoder could not be reached')
  }
  // Outside the try: a provider that answers with a shape this cannot read is
  // not an unreachable provider, and reporting it as one would hide the real
  // fault behind a message that invites a retry.
  return { places: publishable(parse(body)).slice(0, GEOCODE_RESULTS_MAX) }
}

/**
 * The answers a compose request could actually carry, by the contract that
 * will receive them.
 *
 * Not belt-and-braces: these are the *provider's* strings, and the contract
 * refuses several things a geocoder really answers with — OSM has a node at
 * 0,0, and a `display_name` or a POI name can run past the field caps. Offered
 * unchecked, such a candidate is a row the viewer picks and a publish that
 * then fails with the generic refusal, naming nothing about the pin.
 *
 * Dropped rather than repaired: a truncated address is a different place, and
 * the remaining candidates are the better answer.
 */
function publishable(places: GeocodedPlace[]): GeocodedPlace[] {
  const out: GeocodedPlace[] = []
  for (const place of places) {
    const parsed = geocodedPlaceSchema.safeParse(place)
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

/**
 * The places an address might be, best first.
 *
 * An empty list is a successful answer — the provider knows nowhere by that
 * name — where an unreachable provider raises. The two read differently to a
 * viewer: one is a line to retype, the other a button to press again.
 *
 * Keyed on the query as typed, lower-cased, so the same address asked twice is
 * one request. An empty answer is deliberately not cached: it is the one
 * result a provider hiccup can fabricate, and remembering it would make a
 * blank reply outlive the blip that caused it.
 */
export async function geocodePlaces(
  query: string,
  fetchFn: GeocodeFetch = liveFetch,
): Promise<GeocodeResult> {
  const normalized = query.trim()
  if (!normalized) return { places: [] }
  return cache({
    type: 'geocode',
    params: [provider().name, normalized.toLowerCase()],
    keep: (result) => result.places.length > 0,
    fetch: () => lookup(normalized, fetchFn),
  })
}

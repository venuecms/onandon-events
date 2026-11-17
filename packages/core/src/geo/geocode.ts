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
// One request per lookup either way — never one per keystroke, which is what
// the compose form's explicit button is for: Nominatim's usage policy forbids
// autocomplete against it outright, and this is the half of that promise that
// lives in code rather than in the UI.
//
// Both answers are cached, which is the other half. A geocoder's answer is the
// same for every viewer and barely changes in a decade, so the read-through
// cache is where a repeated address stops being a repeated request.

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
 * read off that rather than guessed: whichever part appears first in the
 * formatted line comes first here. A part the formatted line does not mention
 * falls back to road-then-number, which is the more common of the two.
 */
function streetLine(
  label: string,
  road: string | undefined,
  house: string | undefined,
): string | undefined {
  if (!road) return house
  if (!house) return road
  const [atRoad, atHouse] = [label.indexOf(road), label.indexOf(house)]
  const houseFirst = atHouse !== -1 && atRoad !== -1 && atHouse < atRoad
  return houseFirst ? `${house} ${road}` : `${road} ${house}`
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
  return { places: parse(body).slice(0, GEOCODE_RESULTS_MAX) }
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

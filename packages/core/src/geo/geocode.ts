import { geocodedPlaceSchema } from '@onandon/events-contracts'
import { GEOCODE_RESULTS_MAX } from '@onandon/events-contracts/primitives'
import { BRAND_NAME } from '../brand.ts'
import { cache } from '../cache.ts'
import { appUrl, opencageApiKey, redisKeyPrefix } from '../config.ts'
import { GeocodeBusyError, GeocodeUnavailableError } from '../errors.ts'
import { failFastRedisClient } from '../redis.ts'
import { isObject } from '../utils.ts'
import type { GeocodeResult, GeocodedPlace } from '@onandon/events-contracts'

// Turning the address a viewer typed into a coordinate, so a composed event
// has a pin rather than a line of text (VEN-1143).
//
// Two providers, chosen by whether a key is configured. Nominatim is the free
// one and the default; OpenCage takes over wherever `OPENCAGE_API_KEY` is set.
//
// What this module owes Nominatim, whose usage policy is the strict one, and
// all three are enforced here rather than described:
//
//  - An identifying User-Agent on every request (see userAgent).
//  - One request per press of the compose form's button. It forbids
//    autocomplete outright, so there is no per-keystroke path to this
//    function, and the form holds its button until a request settles.
//  - At most one request a second from the whole deployment, which is what
//    `awaitSecond` is for. The read-through cache takes the repeats out
//    first — a geocoder's answer is the same for every viewer and barely
//    changes in a decade — and the gate bounds what is left.
//
// The last one is the obligation a deployment gets blocked for. It is also the
// one a key removes: with OPENCAGE_API_KEY set the quota is bought rather than
// borrowed, so the gate stands down.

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

// Where the house number goes relative to the street name, for the countries
// that lead with it. A convention, not data either provider states: Nominatim
// writes "25, Holzmarktstraße" for an address Germany writes as
// "Holzmarktstraße 25", so its own formatting cannot be read for the answer.
//
// The leading-number list is the shorter one and so the one enumerated; every
// other country, and any answer that named no country, takes number-last. A
// wrong guess misorders a line a reader still understands, and the coordinate
// beside it is unaffected either way.
const HOUSE_NUMBER_FIRST = new Set([
  'AU',
  'CA',
  'FR',
  'GB',
  'HK',
  'IE',
  'IN',
  'MY',
  'NZ',
  'PH',
  'SG',
  'TH',
  'US',
  'ZA',
])

/** The street line as the country it is in writes one. */
function streetLine(
  country: string | undefined,
  road: string | undefined,
  house: string | undefined,
): string | undefined {
  if (!road) return house
  if (!house) return road
  return country && HOUSE_NUMBER_FIRST.has(country)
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

function placeFrom({
  label,
  name,
  latitude,
  longitude,
  components,
}: {
  label: string | undefined
  /**
   * What the provider calls the place, and only that — there is deliberately no
   * fallback to the formatted line's leading chunk. Nominatim answers `name:
   * ""` for a plain street address and leads `display_name` with the house
   * number, so that fallback named places "20"; a street address simply has no
   * venue name, and the fields below are what locates it.
   */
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
  const country = countryCode(components)
  return {
    label,
    name: venueName(name, components),
    latitude,
    longitude,
    street: streetLine(
      country,
      firstOf(components, ROAD_KEYS),
      text(components.house_number),
    ),
    locality: firstOf(components, LOCALITY_KEYS),
    region: firstOf(components, REGION_KEYS),
    country,
    postalCode: text(components.postcode),
  }
}

// Every component key either provider answers with that this module reads as
// an address part. The name check below compares against all of them rather
// than against the fields actually emitted: `suburb` loses to `city` for
// `locality`, and a result named "Friedrichshain" in Berlin would otherwise
// find nothing to match.
const ADDRESS_COMPONENT_KEYS = [
  ...ROAD_KEYS,
  ...LOCALITY_KEYS,
  ...REGION_KEYS,
  'house_number',
  'postcode',
  'country',
  'country_code',
] as const

/**
 * The place's name, or nothing when what the provider called it is one of the
 * address parts beside it.
 *
 * A geocoder answers for addresses as well as venues, and says so by naming
 * the result after a component: Nominatim leads `display_name` with the house
 * number, OpenCage points `_type` at `road` or `neighbourhood`. Published,
 * that name is the venue's — "20" or "Friedrichshain" over the street it came
 * from — and it overwrites the line the viewer typed, which is the one real
 * name anyone here has for the place.
 *
 * Compared against the components rather than decided from the provider's
 * taxonomy of kinds, which is OSM's whole place vocabulary and so a list of
 * the ones someone thought of. A name that repeats a part of its own address
 * says nothing the record does not already carry. The cost is a venue named
 * exactly after its own street or town, which loses a name the formatted label
 * still shows.
 */
function venueName(
  name: string | undefined,
  components: Record<string, unknown>,
): string | undefined {
  if (!name) return undefined
  const key = name.trim().toLowerCase()
  for (const part of ADDRESS_COMPONENT_KEYS) {
    if (text(components[part])?.toLowerCase() === key) return undefined
  }
  return name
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

/**
 * What OpenCage calls the place.
 *
 * It names the component holding its own answer in `_type` rather than under a
 * fixed key: a club arrives as `components.venue` with `_type: 'venue'`, and a
 * street as `components.road` with `_type: 'road'`. Which of those two is a
 * venue name is not decided here — `placeFrom` drops a name that only repeats
 * an address field, and every `_type` naming an address part produces exactly
 * that. An enumeration of those parts was the first attempt and the wrong
 * shape: `_type` ranges over OSM's whole place taxonomy (`neighbourhood`,
 * `city_district`, `quarter`, `house`, …), so the list was a list of the ones
 * someone had thought of.
 */
function opencageName(components: Record<string, unknown>): string | undefined {
  const kind = text(components._type)
  return kind ? text(components[kind]) : undefined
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
  return placeFrom({
    label: text(raw.formatted),
    name: opencageName(components),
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
  /**
   * Whether a lookup to this provider goes through the rate gate. Nominatim
   * lends its quota and blocks an IP that abuses it, so it does; OpenCage
   * sells one and answers for its own limits, so it does not.
   */
  gated: boolean
  url: (query: string) => string
  headers: Record<string, string>
  parse: (body: unknown) => GeocodedPlace[]
}

function nominatimProvider(): Provider {
  return {
    name: 'nominatim',
    gated: true,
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
    gated: false,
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

// A gate that answers quickly or not at all: it sits in front of a lookup a
// viewer is watching, and a slow redis must not add to what they wait for.
const GATE_TIMEOUT_MS = 250

// The key names the second, so it only has to outlive the one it names. The
// allowance is one by construction: whoever sets the key has that second, and
// there is no counter to raise.
const SECOND_MS = 1_000

// The handshake's own allowance, so a cold instance does not lose the deadline
// above to it and send unclaimed. Larger than that deadline, because a cold TLS
// handshake does not fit inside it and a budget that cannot be met is the same
// as none. A cold compose pays this and then the deadline, after the cache's
// own client has paid a handshake of its own.
const CONNECT_BUDGET_MS = 500
const getGateRedisClient = failFastRedisClient('geocode', CONNECT_BUDGET_MS)

/**
 * Take the request for the second the clock is in, or answer false because
 * someone already has it.
 *
 * `SET NX PX` is the same one-holder-at-a-time primitive the ingest lease and
 * the auth lock use, keyed on the second so it expires itself — a counter would
 * need a second round trip to bound, and a lease held across the request would
 * make the ceiling "one in flight" rather than "one per second".
 *
 * Fails *open*, for both a missing redis and a failing one. A deployment with
 * no REDIS_URL still has a working compose form, and our own cache being down
 * is not a reason to report a provider that is up as unavailable — the policy
 * is a ceiling on sustained traffic, and the alternative is an outage of ours
 * standing in for one of theirs.
 */
async function claimSecond(): Promise<boolean> {
  // Cleared in the `finally`, the way cache.ts's withTimeout does it: a timer
  // left pending after redis has answered holds a serverless function awake
  // for the rest of its deadline, and strands a callback under fake timers.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Taken before the deadline below starts: a deadline spanning the handshake
    // is one a cold instance loses every time, and losing it here means sending
    // without having claimed anything.
    const redis = await getGateRedisClient()
    if (!redis) return true
    // Deliberately NOT scoped by environment, the one other key that is not
    // (store.ts's ingest lease): the ceiling belongs to the egress IP the
    // provider sees, and a preview sharing a redis URL with production is
    // sharing that address too. Scoped, each would hold a second of its own and
    // the two together would send twice the rate from one place.
    //
    // The clock is read after the handshake, not before: a timestamp taken
    // ahead of a redis round trip can name a second that has already passed,
    // and claiming a past second leaves the real one free for a second sender.
    const key = `${redisKeyPrefix()}:geocode:rate:${Math.floor(
      Date.now() / SECOND_MS,
    )}`
    const claim = redis.set(key, '1', {
      condition: 'NX',
      expiration: { type: 'PX', value: SECOND_MS },
    })
    const timeout = new Promise<'OK'>((resolve) => {
      timer = setTimeout(() => resolve('OK'), GATE_TIMEOUT_MS)
    })
    return (await Promise.race([claim, timeout])) === 'OK'
  } catch (error) {
    console.error('[geocode] the rate gate failed open', error)
    return true
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Wait for the gate rather than refusing at the first miss.
 *
 * One token a second is the whole deployment's, so two viewers pressing Find
 * in the same second is an ordinary collision and not abuse — refusing the
 * second one would report a provider that is up as unavailable. So the loser
 * sleeps to the next second and asks once more; only a second miss is a
 * refusal, which by then means sustained traffic rather than a coincidence.
 *
 * Jittered inside that second, because without it every loser wakes at the
 * same instant and all but one lose again. One retry, not a queue: the viewer
 * is watching a spinner, and the lookup's own deadline is five seconds.
 */
async function awaitSecond(): Promise<boolean> {
  if (await claimSecond()) return true
  const at = Date.now()
  const nextSecond = (Math.floor(at / SECOND_MS) + 1) * SECOND_MS
  const waitMs = nextSecond - at + Math.floor(Math.random() * SECOND_MS)
  await new Promise((resolve) => setTimeout(resolve, waitMs))
  return claimSecond()
}

async function lookup(
  query: string,
  fetchFn: GeocodeFetch,
): Promise<GeocodeResult> {
  const { url, headers, parse, gated } = provider()
  // Before the request, and only for the provider whose quota is borrowed. The
  // viewer is told the lookup is unavailable, which is what it is for them —
  // and the one message the dialog shows for it already says the event can be
  // published without it.
  if (gated && !(await awaitSecond())) {
    throw new GeocodeBusyError('the address lookup is busy, try again')
  }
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

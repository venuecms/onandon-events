import { geocodedPlaceSchema } from '@onandon/events-contracts'
import { GEOCODE_RESULTS_MAX } from '@onandon/events-contracts/primitives'
import { BRAND_NAME } from '../brand.ts'
import { cache } from '../cache.ts'
import { appUrl, opencageApiKey, redisKeyPrefix } from '../config.ts'
import { GeocodeBusyError, GeocodeUnavailableError } from '../errors.ts'
import { failFastRedisClient } from '../redis.ts'
import { isObject } from '../utils.ts'
import type { GeocodeResult, GeocodedPlace } from '@onandon/events-contracts'

// Nominatim's usage policy: an identifying User-Agent, no autocomplete, and at
// most one request a second per deployment (`awaitSecond`). OpenCage, used
// wherever OPENCAGE_API_KEY is set, is not rate-gated.
export type GeocodeFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

const TIMEOUT_MS = 5_000

const liveFetch: GeocodeFetch = (url, init) => globalThis.fetch(url, init)

/** Nominatim refuses or blocks a request without an identifying User-Agent. */
function userAgent(): string {
  const origin = appUrl()
  return origin ? `${BRAND_NAME} (+${origin})` : BRAND_NAME
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.trim() || undefined
}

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

// Ordered largest first, so a city that also names a district reads as the city.
const LOCALITY_KEYS = [
  'city',
  'town',
  'village',
  'municipality',
  'suburb',
  'hamlet',
] as const

const REGION_KEYS = ['state', 'county', 'region', 'province'] as const

const ROAD_KEYS = ['road', 'pedestrian', 'footway', 'path'] as const

// Countries that write the house number before the street. Nominatim's own
// formatting can't be read for this; everywhere else takes number-last.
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

/** Upper-cased two-letter code; falls back to the name since both providers sometimes answer with one. */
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
  /** No fallback to the label's leading chunk: Nominatim leads it with the house number. */
  name: string | undefined
  latitude: string | undefined
  longitude: string | undefined
  components: Record<string, unknown>
}): GeocodedPlace | null {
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

// All keys, not just the emitted fields: `suburb` loses to `city` for
// `locality`, but a result named after its suburb must still match.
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
 * Drops a name that only repeats one of the place's own address parts, which is
 * how a geocoder names a street address ("20", "Friedrichshain").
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
    latitude: text(raw.lat),
    longitude: text(raw.lon),
    components: isObject(raw.address) ? raw.address : {},
  })
}

function nominatimPlaces(body: unknown): GeocodedPlace[] {
  if (!Array.isArray(body)) return []
  return body.map(nominatimPlace).filter((p): p is GeocodedPlace => p !== null)
}

/** OpenCage names the component holding its own answer in `_type`. */
function opencageName(components: Record<string, unknown>): string | undefined {
  const kind = text(components._type)
  return kind ? text(components[kind]) : undefined
}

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
        no_annotations: '1',
      })}`,
    headers: { accept: 'application/json' },
    parse: opencagePlaces,
  }
}

/** Not a fallback chain: retrying the other provider would double traffic to a free service. */
function provider(): Provider {
  const key = opencageApiKey()
  return key ? opencageProvider(key) : nominatimProvider()
}

const GATE_TIMEOUT_MS = 250

const SECOND_MS = 1_000
const getGateRedisClient = failFastRedisClient('geocode')

/**
 * Claims the current second's single request slot. Fails open on a missing or
 * failing redis, so our outage never reports a working provider as unavailable.
 */
async function claimSecond(): Promise<boolean> {
  // Not environment-scoped: the ceiling belongs to the shared egress IP. The
  // clock is read here so a stale timestamp can't claim a second already passed.
  const key = `${redisKeyPrefix()}:geocode:rate:${Math.floor(
    Date.now() / SECOND_MS,
  )}`
  // Cleared in `finally`: a pending timer keeps a serverless function awake.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const claim = async () => {
      const redis = await getGateRedisClient()
      if (!redis) return 'OK'
      return redis.set(key, '1', {
        condition: 'NX',
        expiration: { type: 'PX', value: SECOND_MS },
      })
    }
    const timeout = new Promise<'OK'>((resolve) => {
      timer = setTimeout(() => resolve('OK'), GATE_TIMEOUT_MS)
    })
    return (await Promise.race([claim(), timeout])) === 'OK'
  } catch (error) {
    console.error('[geocode] the rate gate failed open', error)
    return true
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Two viewers in the same second is an ordinary collision, so the loser
 * retries once in the next second, jittered so losers don't collide again.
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
    console.error('[geocode] lookup failed', error)
    throw new GeocodeUnavailableError('the geocoder could not be reached')
  }
  // Outside the try: an unreadable answer is a bug, not an unreachable provider.
  return { places: publishable(parse(body)).slice(0, GEOCODE_RESULTS_MAX) }
}

/**
 * Drops candidates the compose contract would refuse (OSM has a node at 0,0;
 * names can exceed field caps), rather than letting a pick fail at publish.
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
 * An empty list means nowhere matched; an unreachable provider throws. Empty
 * answers are not cached, since a provider hiccup can fabricate one.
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

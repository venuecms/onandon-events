import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { geocodeResultSchema } from '@onandon/events-contracts'
import { GeocodeBusyError, GeocodeUnavailableError } from '../errors.ts'
import { geocodePlaces } from './geocode.ts'
import type { GeocodeFetch } from './geocode.ts'

// The cache and the rate gate in front of the lookup are real here — between
// them they are most of what keeps this from hammering a free service — so
// redis is stubbed rather than either module, and every test asks about its own
// address.
//
// `null` by default, which is both modules' fail-open path: a deployment with
// no REDIS_URL still composes. The gate's own tests swap in a keyspace.
const redis = vi.hoisted(() => ({
  claimed: new Set<string>(),
  present: false,
}))

vi.mock('../events/store.ts', () => ({ KEY_PREFIX: 'test' }))
vi.mock('../redis.ts', () => ({
  failFastRedisClient: () => () =>
    Promise.resolve(
      redis.present
        ? {
            // Only the one command the gate issues, with SET NX's reply slot.
            set: (key: string) => {
              if (redis.claimed.has(key)) return Promise.resolve(null)
              redis.claimed.add(key)
              return Promise.resolve('OK')
            },
            get: () => Promise.resolve(null),
          }
        : null,
    ),
}))

function answering(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
) {
  return vi.fn<GeocodeFetch>(() =>
    Promise.resolve({
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: () => Promise.resolve(body),
    }),
  )
}

// A distinct query per test, since the in-process cache layer outlives one.
function someAddress() {
  return `Fylkingen ${randomUUID()}`
}

const NOMINATIM_FYLKINGEN = {
  display_name:
    'Fylkingen, Torkel Knutssonsgatan 2, Södermalm, Stockholm, 118 25, Sweden',
  name: 'Fylkingen',
  lat: '59.3157',
  lon: '18.0506',
  address: {
    house_number: '2',
    road: 'Torkel Knutssonsgatan',
    suburb: 'Södermalm',
    city: 'Stockholm',
    state: 'Stockholm County',
    postcode: '118 25',
    country: 'Sweden',
    country_code: 'se',
  },
}

// APP_URL is read by half of core, and a worker runs more than one file, so
// what this suite sets it to must not outlive the suite.
afterEach(() => {
  vi.unstubAllEnvs()
})

beforeEach(() => {
  redis.claimed.clear()
  redis.present = false
  vi.unstubAllEnvs()
  // No key: the free provider is the default, and the deployment's origin is
  // what it is asked to identify us by.
  vi.stubEnv('OPENCAGE_API_KEY', '')
  vi.stubEnv('APP_URL', 'https://events.onandon.cc')
})

describe('the free provider', () => {
  it('reads an answer into a place the contract accepts', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    const result = await geocodePlaces(someAddress(), fetchFn)
    expect(geocodeResultSchema.parse(result).places).toEqual([
      {
        label: NOMINATIM_FYLKINGEN.display_name,
        name: 'Fylkingen',
        latitude: '59.3157',
        longitude: '18.0506',
        street: 'Torkel Knutssonsgatan 2',
        locality: 'Stockholm',
        region: 'Stockholm County',
        // The lexicon's address variant means `country` as the code, and that
        // is the field it makes required.
        country: 'SE',
        postalCode: '118 25',
      },
    ])
  })

  it('asks nominatim, identifying this deployment', async () => {
    const fetchFn = answering([])
    await geocodePlaces('Fylkingen, Stockholm', fetchFn)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toContain('nominatim.openstreetmap.org/search')
    expect(url).toContain('q=Fylkingen%2C+Stockholm')
    // A request without one is refused outright, and a generic one is how a
    // deployment gets blocked for someone else's traffic.
    expect(init.headers['user-agent']).toBe(
      'on+on (+https://events.onandon.cc)',
    )
  })

  // Nominatim writes "2, Main Street" and "25, Holzmarktstraße" alike, so the
  // order can only come from the country the answer carries.
  it.each([
    ['a country that leads with the number', 'us', '2 Main Street'],
    ['one that does not', 'de', 'Main Street 2'],
    ['an answer with no country at all', undefined, 'Main Street 2'],
  ])('writes the street line for %s', async (_name, code, expected) => {
    const fetchFn = answering([
      {
        display_name: '2, Main Street, Springfield, 62701',
        name: 'A hall',
        lat: '39.7817',
        lon: '-89.6501',
        address: {
          house_number: '2',
          road: 'Main Street',
          city: 'Springfield',
          postcode: '62701',
          ...(code ? { country_code: code } : {}),
        },
      },
    ])
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.street).toBe(expected)
  })

  // Nominatim's real shape for a street address, checked against the live API:
  // `name` is empty and display_name leads with the house number, so a
  // fallback to the formatted line's first chunk named the place "20".
  it('leaves a plain street address unnamed rather than naming it by number', async () => {
    const fetchFn = answering([
      {
        display_name: '20, West 34th Street, Manhattan, New York, 10001',
        name: '',
        lat: '40.7484',
        lon: '-73.9857',
        address: {
          house_number: '20',
          road: 'West 34th Street',
          city: 'New York',
          postcode: '10001',
          country_code: 'us',
        },
      },
    ])
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.name).toBeUndefined()
    expect(place.street).toBe('20 West 34th Street')
  })

  // Offered unchecked, such a candidate is a row the viewer picks and a
  // publish that then fails for a reason naming nothing about the pin.
  it.each([
    ['the 0,0 sentinel', { lat: '0', lon: '0' }],
    ['a latitude off the planet', { lat: '95.1', lon: '13.4' }],
    ['a label past the field cap', { display_name: 'x'.repeat(501) }],
    ['a name past the field cap', { name: 'x'.repeat(201) }],
    ['a coordinate written as hex', { lat: '0x3B', lon: '13.4' }],
    ['one in exponent notation pg cannot cast', { lat: '1e999', lon: '13.4' }],
  ])('drops an answer the contract would refuse: %s', async (_name, bad) => {
    const fetchFn = answering([{ ...NOMINATIM_FYLKINGEN, ...bad }])
    expect(await geocodePlaces(someAddress(), fetchFn)).toEqual({ places: [] })
  })

  it('keeps a full country name when no code was given', async () => {
    const fetchFn = answering([
      {
        display_name: 'Fylkingen, Sweden',
        lat: '59.3157',
        lon: '18.0506',
        address: { country: 'Sweden' },
      },
    ])
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.country).toBe('Sweden')
  })

  it('names a place the provider named', async () => {
    const fetchFn = answering([
      {
        display_name: 'Fylkingen, Stockholm',
        name: 'Fylkingen',
        lat: '59.3',
        lon: '18.0',
      },
    ])
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.name).toBe('Fylkingen')
  })

  // Nothing to pin and nothing to show: an entry like this is not a place, and
  // keeping it would put a row in the picker that resolves to nowhere.
  it('drops an answer with no coordinate', async () => {
    const fetchFn = answering([
      { display_name: 'Somewhere', name: 'Somewhere', lat: '59.3' },
      NOMINATIM_FYLKINGEN,
    ])
    const { places } = await geocodePlaces(someAddress(), fetchFn)
    expect(places.map((place) => place.name)).toEqual(['Fylkingen'])
  })

  it('answers nowhere rather than failing when the provider knows none', async () => {
    const { places } = await geocodePlaces(someAddress(), answering([]))
    expect(places).toEqual([])
  })

  it('does not ask at all for a blank address', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    expect(await geocodePlaces('   ', fetchFn)).toEqual({ places: [] })
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

describe('a provider that did not answer', () => {
  it('raises on a status, rather than reading it as nowhere', async () => {
    const fetchFn = answering('rate limited', { ok: false, status: 429 })
    await expect(geocodePlaces(someAddress(), fetchFn)).rejects.toThrow(
      GeocodeUnavailableError,
    )
  })

  it('raises when the request itself fails', async () => {
    const fetchFn = vi.fn<GeocodeFetch>(() =>
      Promise.reject(new Error('socket hang up')),
    )
    await expect(geocodePlaces(someAddress(), fetchFn)).rejects.toThrow(
      GeocodeUnavailableError,
    )
  })

  // A shape this cannot read is not an unreachable provider, and reporting it
  // as one would invite a retry that can only fail the same way.
  it('reads an unrecognizable body as nowhere', async () => {
    const { places } = await geocodePlaces(someAddress(), answering({ a: 1 }))
    expect(places).toEqual([])
  })
})

describe('the cache in front of the lookup', () => {
  it('asks once for the same address asked twice', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    const query = someAddress()
    await geocodePlaces(query, fetchFn)
    await geocodePlaces(`  ${query.toUpperCase()}  `, fetchFn)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  // The one answer a provider hiccup can fabricate, so remembering it would
  // make a blank reply outlive the blip that caused it.
  it('does not remember an empty answer', async () => {
    const fetchFn = answering([])
    const query = someAddress()
    await geocodePlaces(query, fetchFn)
    await geocodePlaces(query, fetchFn)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })
})

describe('opencage, where a key is configured', () => {
  beforeEach(() => {
    vi.stubEnv('OPENCAGE_API_KEY', 'k-123')
  })

  it('reads its answer, numeric coordinates and all', async () => {
    const fetchFn = answering({
      results: [
        {
          formatted: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm',
          geometry: { lat: 59.3157, lng: 18.0506 },
          components: {
            _type: 'venue',
            venue: 'Fylkingen',
            road: 'Torkel Knutssonsgatan',
            house_number: '2',
            city: 'Stockholm',
            postcode: '118 25',
            country_code: 'se',
          },
        },
      ],
    })
    const { places } = await geocodePlaces(someAddress(), fetchFn)
    expect(places).toEqual([
      {
        label: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm',
        name: 'Fylkingen',
        latitude: '59.3157',
        longitude: '18.0506',
        street: 'Torkel Knutssonsgatan 2',
        locality: 'Stockholm',
        region: undefined,
        country: 'SE',
        postalCode: '118 25',
      },
    ])
    expect(fetchFn.mock.calls[0][0]).toContain('api.opencagedata.com')
  })

  // The same rule the Nominatim branch follows: an address has no venue name,
  // and taking the component `_type` points at would publish the road as the
  // venue with the street field repeating it underneath.
  it.each([
    ['a road', 'road', 'Holzmarktstraße'],
    ['a postcode', 'postcode', '10243'],
    ['a city', 'city', 'Berlin'],
  ])('does not name a result OpenCage typed as %s', async (_n, kind, value) => {
    const fetchFn = answering({
      results: [
        {
          formatted: 'Holzmarktstraße, 10243 Berlin, Germany',
          geometry: { lat: 52.5111, lng: 13.4324 },
          components: {
            _type: kind,
            [kind]: value,
            road: 'Holzmarktstraße',
            city: 'Berlin',
            postcode: '10243',
            country_code: 'de',
          },
        },
      ],
    })
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.name).toBeUndefined()
  })

  // The list of address `_type`s was the first attempt and the wrong shape:
  // `_type` ranges over OSM's whole taxonomy. A name that only repeats a field
  // the record already carries is dropped whatever the kind was called.
  it('does not name a result after a district it also files as one', async () => {
    const fetchFn = answering({
      results: [
        {
          formatted: 'Friedrichshain, Berlin, Germany',
          geometry: { lat: 52.5155, lng: 13.4542 },
          components: {
            _type: 'neighbourhood',
            neighbourhood: 'Friedrichshain',
            suburb: 'Friedrichshain',
            city: 'Berlin',
            country_code: 'de',
          },
        },
      ],
    })
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.name).toBeUndefined()
  })

  it('still names a venue it typed as one', async () => {
    const fetchFn = answering({
      results: [
        {
          formatted: 'Kater Blau, Holzmarktstraße 25, Berlin',
          geometry: { lat: 52.5111, lng: 13.4324 },
          components: { _type: 'venue', venue: 'Kater Blau' },
        },
      ],
    })
    const [place] = (await geocodePlaces(someAddress(), fetchFn)).places
    expect(place.name).toBe('Kater Blau')
  })

  // The key is a secret the cache key must not carry, and the provider name is
  // one it must: switching provider cannot serve the other one's answer.
  it('keys its entries apart from the free provider', async () => {
    const query = someAddress()
    const opencage = answering({ results: [] })
    await geocodePlaces(query, opencage)
    vi.stubEnv('OPENCAGE_API_KEY', '')
    const nominatim = answering([NOMINATIM_FYLKINGEN])
    const { places } = await geocodePlaces(query, nominatim)
    expect(places).toHaveLength(1)
    expect(nominatim).toHaveBeenCalledTimes(1)
  })
})

// Nominatim's ceiling is one request a second from the whole deployment, which
// the cache cannot hold on its own: it only takes the repeats out, and distinct
// addresses are distinct requests.
describe('the rate gate', () => {
  const SECOND = 1_700_000_000_000

  // The gate reads the clock itself, at the moment it claims — so these drive
  // the real `Date.now` under fake timers rather than passing a timestamp in.
  beforeEach(() => {
    redis.present = true
    vi.useFakeTimers()
    vi.setSystemTime(SECOND)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('lets one request a second through to the free provider', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    const { places } = await geocodePlaces(someAddress(), fetchFn)
    expect(places).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('lets the next second through', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    await geocodePlaces(someAddress(), fetchFn)
    vi.setSystemTime(SECOND + 1_000)
    await geocodePlaces(someAddress(), fetchFn)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  // Two viewers in one second is a collision, not abuse: the loser waits for
  // the next second rather than being told the provider is unavailable.
  it('waits for the next second rather than refusing the loser', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    await geocodePlaces(someAddress(), fetchFn)
    vi.setSystemTime(SECOND + 400)
    const second = geocodePlaces(someAddress(), fetchFn)
    await vi.advanceTimersByTimeAsync(2 * 1_000)
    expect((await second).places).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  // And only then is it a refusal, which by then means sustained traffic.
  it('refuses when the next second is taken too', async () => {
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    // Every second this test can reach is already claimed.
    for (let i = 0; i <= 3; i++) {
      redis.claimed.add(
        `venue:v1:geocode:rate:${Math.floor(SECOND / 1_000) + i}`,
      )
    }
    // The assertion is attached before the clock moves, not after: the
    // rejection happens inside advanceTimersByTimeAsync, and a promise that
    // rejects with no handler yet fails the run as an unhandled rejection —
    // with every test still reported as passing.
    const refused = expect(
      geocodePlaces(someAddress(), fetchFn),
    ).rejects.toThrow(GeocodeBusyError)
    await vi.advanceTimersByTimeAsync(2 * 1_000)
    await refused
    expect(fetchFn).not.toHaveBeenCalled()
  })

  // The ceiling belongs to the egress IP the provider sees, which a preview
  // sharing a redis URL with production shares too — so the key is the one
  // other unscoped key in the keyspace, not an environmentKey.
  it('holds one ceiling across environments, not one each', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    await geocodePlaces(someAddress(), fetchFn)
    // The cache writes through the same stub, so only the gate's keys.
    expect(
      [...redis.claimed].filter((k) => k.includes('geocode:rate')),
    ).toEqual([`venue:v1:geocode:rate:${Math.floor(SECOND / 1_000)}`])
  })

  // The quota is bought rather than borrowed there, and OpenCage answers for
  // its own limits.
  it('stands down for a provider with a key', async () => {
    vi.stubEnv('OPENCAGE_API_KEY', 'k-123')
    const fetchFn = answering({ results: [] })
    await geocodePlaces(someAddress(), fetchFn)
    await geocodePlaces(someAddress(), fetchFn)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  // Our own cache being down is not a reason to report a provider that is up
  // as unavailable.
  it('fails open when redis is not there', async () => {
    redis.present = false
    const fetchFn = answering([NOMINATIM_FYLKINGEN])
    await geocodePlaces(someAddress(), fetchFn)
    await geocodePlaces(someAddress(), fetchFn)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })
})

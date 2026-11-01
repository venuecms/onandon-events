import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RADIUS_KM,
  carriesFilterParams,
  collectFacetOptions,
  effectiveRadiusKm,
  filterEvents,
  hasActiveFilters,
  hasFilterParams,
  isExactlyIndexed,
  locationCoords,
  toEventFilters,
} from './filter'
import type { VenueEvent } from './types'

function makeEvent(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${overrides.rkey ?? 'rk'}`,
    did: 'did:plc:test',
    rkey: 'rk',
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

const berlin = makeEvent({
  rkey: 'berlin',
  name: 'Berlin Noise Night',
  locations: [
    { locality: 'Berlin', country: 'DE', name: 'Berghain' },
    { latitude: '52.52', longitude: '13.405' },
  ],
  artists: [
    { name: 'Kali Malone', order: 0 },
    { name: 'Ellen Arkbro', order: 1 },
  ],
  tags: ['drone'],
})

const stockholm = makeEvent({
  rkey: 'sthlm',
  name: 'Stockholm Show',
  locations: [
    {
      locality: 'Stockholm',
      country: 'SE',
      latitude: '59.315',
      longitude: '18.032',
    },
  ],
  artists: [{ name: 'Kali Malone', order: 0 }],
})

const virtual = makeEvent({
  rkey: 'virt',
  name: 'Online Stream',
  mode: 'virtual',
})

const all = [berlin, stockholm, virtual]

describe('filterEvents', () => {
  it('filters by artist name case-insensitively', () => {
    expect(filterEvents(all, { artist: 'kali malone' })).toEqual([
      berlin,
      stockholm,
    ])
    expect(filterEvents(all, { artist: 'Ellen Arkbro' })).toEqual([berlin])
  })

  it('matches location filter against locality and country', () => {
    expect(filterEvents(all, { location: 'berlin' })).toEqual([berlin])
    expect(filterEvents(all, { location: 'SE' })).toEqual([stockholm])
  })

  it('filters by proximity to a point', () => {
    // ~5km from Berlin center: only the Berlin event is within 50km.
    expect(filterEvents(all, { lat: 52.5, lng: 13.45 })).toEqual([berlin])
    // Huge radius covers both geo-tagged events.
    expect(filterEvents(all, { lat: 52.5, lng: 13.45, radius: 2000 })).toEqual([
      berlin,
      stockholm,
    ])
  })

  it('ignores geo params that did not parse', () => {
    expect(
      filterEvents(all, toEventFilters({ lat: 'abc', lng: '13.45' })),
    ).toEqual(all)
  })

  it('falls back to the default radius rather than matching nothing', () => {
    // The coordinates are the filter; a missing or nonsensical radius must
    // only affect how wide it is.
    expect(filterEvents(all, { lat: 52.5, lng: 13.45, radius: 0 })).toEqual([
      berlin,
    ])
    expect(filterEvents(all, { lat: 52.5, lng: 13.45, radius: -10 })).toEqual([
      berlin,
    ])
  })

  it('applies the same radius the filter bar displays', () => {
    // The bar labels the active radius with effectiveRadiusKm; reading
    // f.radius directly showed "within 0 km" while 50 km was in force.
    expect(effectiveRadiusKm({})).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: 0 })).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: -10 })).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: 25 })).toBe(25)
  })

  it('treats the equator and prime meridian as real coordinates', () => {
    // lat/lng of 0 are valid; a truthiness check would silently ignore them.
    expect(filterEvents(all, { lat: 0, lng: 0 })).toEqual([])
  })

  it('free-text search matches artist names', () => {
    expect(filterEvents(all, { q: 'arkbro' })).toEqual([berlin])
  })

  it('free-text search matches locality', () => {
    expect(filterEvents(all, { q: 'stockholm' })).toEqual([stockholm])
  })

  it('free-text search matches token prefixes as you type', () => {
    expect(filterEvents(all, { q: 'stockh' })).toEqual([stockholm])
    expect(filterEvents(all, { q: 'kali malo' })).toEqual([berlin, stockholm])
  })

  it('free-text search ignores infix fragments', () => {
    expect(filterEvents(all, { q: 'tockholm' })).toEqual([])
  })
})

describe('collectFacetOptions', () => {
  it('collects the same location fields the location filter matches', () => {
    const options = collectFacetOptions(all, 'location', '', 10)
    const values = options.map((o) => o.value)
    expect(values).toContain('Berghain')
    expect(values).toContain('Berlin')
    expect(values).toContain('SE')
    expect(options.find((o) => o.value === 'Berlin')?.count).toBe(1)
    // locationText includes region, so the picker can offer it too.
    const withRegion = makeEvent({
      rkey: 'reg',
      locations: [{ locality: 'Graz', region: 'Styria' }],
    })
    expect(
      collectFacetOptions([withRegion], 'location', 'styr', 10).map(
        (o) => o.value,
      ),
    ).toEqual(['Styria'])
  })

  it('narrows by type-ahead query with prefix semantics', () => {
    expect(
      collectFacetOptions(all, 'artist', 'kali', 10).map((o) => o.value),
    ).toEqual(['Kali Malone'])
    expect(
      collectFacetOptions(all, 'artist', 'malo', 10).map((o) => o.value),
    ).toEqual(['Kali Malone'])
    expect(collectFacetOptions(all, 'artist', 'alone', 10)).toEqual([])
  })

  it('matches queries typed without diacritics', () => {
    const malmo = makeEvent({
      rkey: 'malmo',
      locations: [{ locality: 'Malmö', country: 'SE' }],
    })
    expect(
      collectFacetOptions([malmo], 'location', 'malmo', 10).map((o) => o.value),
    ).toEqual(['Malmö'])
  })

  it('ranks by frequency, bounds to the limit, and dedupes case-insensitively', () => {
    const events = [
      makeEvent({ rkey: 'a', tags: ['Techno', 'drone'] }),
      makeEvent({ rkey: 'b', tags: ['techno'] }),
      makeEvent({ rkey: 'c', tags: ['techno', 'ambient'] }),
    ]
    const options = collectFacetOptions(events, 'tag', '', 2)
    expect(options).toEqual([
      { value: 'Techno', count: 3 },
      { value: 'ambient', count: 1 },
    ])
  })

  it('collects cities with event-level coordinate fallback', () => {
    // Berlin's coordinates live in a separate location entry from its
    // locality; the facet pairs them at the event level.
    expect(collectFacetOptions(all, 'city', '', 10)).toEqual([
      { value: 'Berlin', count: 1, lat: 52.52, lng: 13.405 },
      { value: 'Stockholm', count: 1, lat: 59.315, lng: 18.032 },
    ])
  })

  it('averages coordinates across events in the same city', () => {
    const second = makeEvent({
      rkey: 'berlin2',
      name: 'Second Berlin Show',
      locations: [
        { locality: 'Berlin', latitude: '52.50', longitude: '13.40' },
      ],
    })
    const [city] = collectFacetOptions([berlin, second], 'city', 'berl', 10)
    expect(city.value).toBe('Berlin')
    expect(city.count).toBe(2)
    expect(city.lat).toBeCloseTo(52.51)
    expect(city.lng).toBeCloseTo(13.4025)
  })

  it('skips cities without any coordinates', () => {
    const nowhere = makeEvent({
      rkey: 'nw',
      locations: [{ locality: 'Nowhere' }],
    })
    expect(collectFacetOptions([nowhere], 'city', '', 10)).toEqual([])
  })
})

describe('toEventFilters', () => {
  it('passes through trimmed string params', () => {
    expect(
      toEventFilters({
        q: ' techno ',
        location: 'Berlin',
        tag: 'music',
        city: ' Malmö ',
      }),
    ).toEqual({
      q: 'techno',
      location: 'Berlin',
      mode: undefined,
      tag: 'music',
      artist: undefined,
      lat: undefined,
      lng: undefined,
      radius: undefined,
      city: 'Malmö',
    })
  })

  it('drops non-scalar and empty params', () => {
    const out = toEventFilters({
      location: '',
      mode: '   ',
      tag: null,
      artist: ['x'],
      lat: '52.5',
    })
    expect(out.location).toBeUndefined()
    expect(out.mode).toBeUndefined()
    expect(out.tag).toBeUndefined()
    expect(out.artist).toBeUndefined()
    expect(out.lat).toBe(52.5)
  })

  it('keeps the numbers the router parses out of the URL', () => {
    // These arrive as numbers, not strings (the router runs JSON.parse over
    // each param). Dropping them put the URL back without them on every
    // navigation, so geo filtering never took effect.
    const out = toEventFilters({
      q: 2026,
      lat: 52.5111,
      lng: 13.4432,
      radius: 25,
    })
    // Coordinates stay numbers so JSON.stringify writes them back bare;
    // typing them as strings produced `?lat="52.5111"` on every navigation.
    expect(out).toMatchObject({
      q: '2026',
      lat: 52.5111,
      lng: 13.4432,
      radius: 25,
    })
  })
})

describe('hasActiveFilters', () => {
  it('is false for an unfiltered feed', () => {
    expect(hasActiveFilters(toEventFilters({}))).toBe(false)
  })

  it('is true for any narrowing param', () => {
    for (const key of ['q', 'location', 'mode', 'tag', 'artist', 'city']) {
      expect(hasActiveFilters(toEventFilters({ [key]: 'x' }))).toBe(true)
    }
  })

  it('needs both coordinates before geo counts as active', () => {
    expect(hasActiveFilters(toEventFilters({ lat: 52.5 }))).toBe(false)
    expect(hasActiveFilters(toEventFilters({ lng: 13.4 }))).toBe(false)
    expect(hasActiveFilters(toEventFilters({ lat: 52.5, lng: 13.4 }))).toBe(
      true,
    )
  })

  it('counts 0,0 as an active location', () => {
    expect(hasActiveFilters(toEventFilters({ lat: 0, lng: 0 }))).toBe(true)
  })

  it('ignores a radius with no coordinates to apply it to', () => {
    expect(hasActiveFilters(toEventFilters({ radius: 25 }))).toBe(false)
  })
})

describe('hasFilterParams', () => {
  it('matches hasActiveFilters on params that actually narrow', () => {
    expect(hasFilterParams(toEventFilters({}))).toBe(false)
    expect(hasFilterParams(toEventFilters({ tag: 'drone' }))).toBe(true)
    expect(hasFilterParams(toEventFilters({ lat: 52.5, lng: 13.4 }))).toBe(true)
  })

  it('also catches geo params left half-specified', () => {
    // These narrow nothing, so the copy calls the feed unfiltered — but the
    // Clear button still has to offer a way to get rid of them, or they ride
    // along forever and resize the next "Near me" search.
    expect(hasFilterParams(toEventFilters({ lat: 52.5 }))).toBe(true)
    expect(hasFilterParams(toEventFilters({ lng: 13.4 }))).toBe(true)
    expect(hasFilterParams(toEventFilters({ radius: 250 }))).toBe(true)
  })
})

describe('carriesFilterParams', () => {
  it('claims a filtered legacy "/" link for All Events', () => {
    // Links to `/?tag=drone` are still in the wild (and in shared URLs) from
    // when `/` was the All Events feed; For You takes no filter params, so
    // landing there would silently drop them.
    expect(carriesFilterParams({ tag: 'drone' })).toBe(true)
    // Params arrive off a URL as strings, so the question has to be asked of
    // the normalized filters — `lat: '52.5'` is a filter.
    expect(
      carriesFilterParams({ lat: '52.5', lng: '13.4', radius: '25' }),
    ).toBe(true)
  })

  it('leaves the bare landing page alone', () => {
    expect(carriesFilterParams({})).toBe(false)
    // Params the feed has no opinion about are not a destination.
    expect(carriesFilterParams({ utm_source: 'bsky' })).toBe(false)
    // Nor is a param that only looks like one: a coordinate that did not
    // parse is no coordinate at all (toEventFilters drops it), and bouncing
    // on it would strand the viewer on a feed they never asked for.
    expect(carriesFilterParams({ lat: 'abc' })).toBe(false)
  })

  it('treats a param that narrows nothing as a destination anyway', () => {
    // Same rule hasFilterParams encodes: an orphaned radius or a half
    // -specified coordinate is still a deliberate All Events URL, and
    // answering it with For You would lose the viewer's place.
    expect(carriesFilterParams({ radius: 250 })).toBe(true)
    expect(carriesFilterParams({ lat: 52.5 })).toBe(true)
  })

  it('survives whatever the URL actually carries', () => {
    // The router hands over parsed search, which for a hand-typed URL can be
    // anything at all — this runs on every landing page load, so it must not
    // be able to throw there.
    expect(carriesFilterParams(undefined)).toBe(false)
    expect(carriesFilterParams(null)).toBe(false)
    expect(carriesFilterParams('tag=drone')).toBe(false)
    expect(carriesFilterParams(['tag'])).toBe(false)
  })
})

describe('locationCoords', () => {
  it('parses decimal and exponent coordinate strings, whitespace-padded or not', () => {
    expect(locationCoords({ latitude: '52.52', longitude: '13.405' })).toEqual({
      lat: 52.52,
      lng: 13.405,
    })
    expect(locationCoords({ latitude: ' -5.5e1 ', longitude: '.5' })).toEqual({
      lat: -55,
      lng: 0.5,
    })
  })

  it('rejects what Number() alone would admit — the SQL leg casts the same grammar', () => {
    // Number('0x20') is 32 and Number('Infinity') passes parsing, but the
    // pg reader's regex (the same FINITE_NUMBER_RE) reads both rows as
    // coordinate-less; the JS leg must reach the same verdict or the two
    // stores answer one geo filter differently.
    expect(locationCoords({ latitude: '0x20', longitude: '13.0' })).toBeNull()
    expect(
      locationCoords({ latitude: '52.5', longitude: 'Infinity' }),
    ).toBeNull()
    expect(locationCoords({ latitude: 'abc', longitude: '13.0' })).toBeNull()
  })

  it('rejects magnitudes outside the bounded grammar on both legs', () => {
    // '1e999' overflows float8, '1e-999' underflows it (a pg cast *error*,
    // where JS reads a finite 0), '1e200000' overflows even ::numeric — the
    // bounded digit counts reject all three before any cast can abort.
    expect(locationCoords({ latitude: '1e999', longitude: '13.0' })).toBeNull()
    expect(locationCoords({ latitude: '1e-999', longitude: '13.0' })).toBeNull()
    expect(
      locationCoords({ latitude: '1e200000', longitude: '13.0' }),
    ).toBeNull()
    expect(
      locationCoords({ latitude: '9'.repeat(100), longitude: '13.0' }),
    ).toBeNull()
  })
})

describe('isExactlyIndexed', () => {
  // `true` means the narrowed candidates are already the match set, so the
  // page is their first slice and the count is their size. `false` costs a
  // payload re-check per window and an exact `matched` — never correctness.
  const BUILT = true
  const COLD = false
  // The prefix index, refilled under the current definition (VEN-971). A
  // mid-rebuild index holds only part of each token's set, so it cannot
  // answer a text query at all — see the dedicated case below.
  const TEXT = true

  it('accepts the filters the index sets decide exactly', () => {
    expect(isExactlyIndexed({}, COLD, TEXT)).toBe(true)
    expect(isExactlyIndexed({ q: 'techno' }, COLD, TEXT)).toBe(true)
    expect(isExactlyIndexed({ tag: 'ambient' }, COLD, TEXT)).toBe(true)
    expect(isExactlyIndexed({ q: 'techno', tag: 'ambient' }, COLD, TEXT)).toBe(
      true,
    )
  })

  it('accepts mode once the facet indexes are built, and not before', () => {
    // A set per value of a three-value lexicon enum is an exact answer — but
    // only once the backfill has covered the events stored before it existed.
    expect(isExactlyIndexed({ mode: 'inperson' }, BUILT, TEXT)).toBe(true)
    expect(isExactlyIndexed({ mode: 'inperson' }, COLD, TEXT)).toBe(false)
  })

  it('rejects the filters whose indexes only narrow to a superset', () => {
    // artist: the sidecar wins over the record at read time while the index
    // holds both. geo: square cells cover more than the circle. Both are
    // re-checked against payloads, so being here costs reads, not matches.
    expect(isExactlyIndexed({ artist: 'Kali Malone' }, BUILT, TEXT)).toBe(false)
    expect(isExactlyIndexed({ lat: 52.52, lng: 13.405 }, BUILT, TEXT)).toBe(
      false,
    )
  })

  it('rejects location, which matches a substring no prefix index can decide', () => {
    expect(isExactlyIndexed({ location: 'Berlin' }, BUILT, TEXT)).toBe(false)
  })

  it('rejects a query token longer than the prefix index stores', () => {
    // Truncated for the lookup, so the candidates over-match (see MAX_PREFIX).
    expect(isExactlyIndexed({ q: 'short' }, BUILT, TEXT)).toBe(true)
    // A prefix index mid-rebuild holds only some of each token's events, so a
    // text query cannot be answered from it at all (VEN-971).
    expect(isExactlyIndexed({ q: 'short' }, BUILT, false)).toBe(false)
    expect(isExactlyIndexed({ tag: 'ambient' }, BUILT, false)).toBe(true)
    expect(isExactlyIndexed({ q: 'elektroakustisch' }, BUILT, TEXT)).toBe(false)
  })

  it("treats the pickers' clear sentinel as no filter, like filterEvents", () => {
    for (const f of [{ mode: 'all' }, { artist: 'all' }, { location: 'all' }]) {
      expect(filterEvents([], f)).toEqual([])
      expect(isExactlyIndexed(f, COLD, TEXT)).toBe(true)
    }
  })

  it('ignores city, which labels the geo filter rather than narrowing', () => {
    // filterEvents never reads city — only the lat/lng pair it travels with.
    expect(isExactlyIndexed({ city: 'Berlin' }, BUILT, TEXT)).toBe(true)
    expect(
      isExactlyIndexed({ city: 'Berlin', lat: 52.52, lng: 13.4 }, BUILT, TEXT),
    ).toBe(false)
  })

  it('treats a half-specified geo pair as no filter, like filterEvents', () => {
    // One coordinate alone cannot filter (and unparseable params never get
    // this far — toEventFilters drops them), so the exact path is correct.
    expect(isExactlyIndexed({ lat: 52.52 }, BUILT, TEXT)).toBe(true)
  })
})

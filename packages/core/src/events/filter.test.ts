import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RADIUS_KM,
  RADIUS_OPTIONS,
  carriesFilterParams,
  cityFilterLabel,
  cityFilterRoute,
  cityKey,
  collectFacetOptions,
  effectiveRadiusKm,
  explicitRadiusKm,
  facetValueMatches,
  hasActiveFilters,
  hasSearchFilters,
  locationCoords,
  tagParam,
  toEventFilters,
  toUrlFilters,
  toggleTag,
} from './filter.ts'
import type { VenueEvent } from './types.ts'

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

describe('DEFAULT_RADIUS_KM', () => {
  it('is the 100 km circle a viewer who never picked a radius searches', () => {
    // VEN-1100: "in the location selector we should default to 100 rather
    // than 50km". Pinned to the number rather than to the constant, because
    // the number is the product decision — every other radius assertion in
    // the suite reads the constant, so this is the one place a change to it
    // has to be deliberate.
    expect(DEFAULT_RADIUS_KM).toBe(100)
    // And it has to be one of the offered radii: the picker sits empty until
    // the viewer chooses, so a default missing from the list would be a
    // displayed value they could never deliberately re-select.
    expect(RADIUS_OPTIONS).toContain(DEFAULT_RADIUS_KM)
  })
})

describe('effectiveRadiusKm', () => {
  it('falls back for a missing or nonsensical radius', () => {
    // The bar labels the active radius with this; reading f.radius directly
    // showed "within 0 km" while the default was in force.
    expect(effectiveRadiusKm({})).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: 0 })).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: -10 })).toBe(DEFAULT_RADIUS_KM)
    expect(effectiveRadiusKm({ radius: 25 })).toBe(25)
  })
})

describe('explicitRadiusKm', () => {
  it('is the radius the viewer set, and nothing when they never touched it', () => {
    // What a location pick persists (VEN-1047 follow-up): only a radius the
    // viewer chose. Storing the default would freeze the day's default into
    // cookies that outlive any change to it — VEN-1100 was that change.
    // Deliberately not DEFAULT_RADIUS_KM: a value distinguishable from the
    // fallback is the only one that proves this reads f.radius.
    expect(explicitRadiusKm({ radius: 25 })).toBe(25)
    expect(explicitRadiusKm({})).toBeUndefined()
    expect(explicitRadiusKm({ radius: 0 })).toBeUndefined()
    expect(explicitRadiusKm({ radius: -10 })).toBeUndefined()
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
      tag: ['music'],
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

describe('hasSearchFilters', () => {
  const BERLIN = { lat: 52.52, lng: 13.405, radius: 25, city: 'Berlin' }

  it('reads a stored location as no search at all', () => {
    const located = toEventFilters(BERLIN)
    expect(hasSearchFilters(located)).toBe(false)
    // The whole difference from hasActiveFilters, in one place.
    expect(hasActiveFilters(located)).toBe(true)
  })

  it('is true for what the viewer actually typed or picked', () => {
    for (const key of ['q', 'location', 'mode', 'tag', 'artist']) {
      expect(hasSearchFilters(toEventFilters({ ...BERLIN, [key]: 'x' }))).toBe(
        true,
      )
    }
  })

  it('is false for an unfiltered feed', () => {
    expect(hasSearchFilters(toEventFilters({}))).toBe(false)
  })
})

describe('toUrlFilters', () => {
  it('reads the filters a URL is allowed to carry', () => {
    expect(
      toUrlFilters({
        q: ' jazz ',
        location: 'Fylkingen',
        mode: 'inperson',
        tag: 'drone',
        artist: 'Ellen Arkbro',
      }),
    ).toEqual({
      q: 'jazz',
      location: 'Fylkingen',
      mode: 'inperson',
      tag: ['drone'],
      artist: 'Ellen Arkbro',
    })
  })

  it('reads no location at all, whatever the URL says (VEN-1085)', () => {
    // The whole point: a link cannot carry where its author was. Every geo
    // param is absent from the result, so the routes that validate their
    // search with this cannot filter by one.
    const filters = toUrlFilters({
      q: 'drone',
      lat: 59.33,
      lng: 18.06,
      radius: 25,
      city: 'Stockholm',
    })
    expect(filters).toEqual({
      q: 'drone',
      location: undefined,
      mode: undefined,
      tag: undefined,
      artist: undefined,
    })
    expect(hasActiveFilters(filters)).toBe(true)
    expect(hasActiveFilters(toUrlFilters({ lat: 59.33, lng: 18.06 }))).toBe(
      false,
    )
  })

  it('is the URL half of the full filter set the store reads', () => {
    // Composition, not two normalizers to keep in step: whatever a URL may
    // carry means the same thing in both.
    const url = { q: 'jazz', tag: ['drone'], mode: 'inperson' }
    expect(toEventFilters(url)).toEqual({
      ...toUrlFilters(url),
      lat: undefined,
      lng: undefined,
      radius: undefined,
      city: undefined,
    })
  })
})

describe('carriesFilterParams', () => {
  it('claims a filtered legacy "/" link for All Events', () => {
    // Links to `/?tag=drone` are still in the wild (and in shared URLs) from
    // when `/` was the All Events feed; For You takes no filter params, so
    // landing there would silently drop them.
    expect(carriesFilterParams({ tag: 'drone' })).toBe(true)
    // Params arrive off a URL as strings, so the question has to be asked of
    // the normalized filters — `tag: '2026'` is a filter.
    expect(carriesFilterParams({ q: ' 2026 ' })).toBe(true)
  })

  it('leaves the bare landing page alone', () => {
    expect(carriesFilterParams({})).toBe(false)
    // Params the feed has no opinion about are not a destination.
    expect(carriesFilterParams({ utm_source: 'bsky' })).toBe(false)
    // Nor is a param that only looks like one: a value that did not parse is
    // no filter at all (the normalizer drops it), and bouncing on it would
    // strand the viewer on a feed they never asked for.
    expect(carriesFilterParams({ tag: [] })).toBe(false)
  })

  it("is not a destination for a legacy link's location (VEN-1085)", () => {
    // These used to forward: the geo params were filters, and `/` could not
    // answer them. They are read off nothing now and scrubbed on arrival, so
    // forwarding would send the viewer to All Events to see precisely the
    // unfiltered feed `/` already had.
    expect(
      carriesFilterParams({ lat: 52.5, lng: 13.4, radius: 25, city: 'Berlin' }),
    ).toBe(false)
    // With a real filter beside it, the filter is still the reason to go.
    expect(carriesFilterParams({ lat: 52.5, lng: 13.4, tag: 'drone' })).toBe(
      true,
    )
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

  it('rejects what Number() alone would admit — the SQL filter casts the same grammar', () => {
    // Number('0x20') is 32 and Number('Infinity') passes parsing, but the
    // pg reader's regex (the same FINITE_NUMBER_RE) reads both rows as
    // coordinate-less, and the map must not plot what the filter cannot find.
    expect(locationCoords({ latitude: '0x20', longitude: '13.0' })).toBeNull()
    expect(
      locationCoords({ latitude: '52.5', longitude: 'Infinity' }),
    ).toBeNull()
    expect(locationCoords({ latitude: 'abc', longitude: '13.0' })).toBeNull()
  })

  it('rejects magnitudes outside the bounded grammar', () => {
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

describe('cityFilterLabel', () => {
  it('names a picked city, even with its coordinates set', () => {
    expect(
      cityFilterLabel({ city: 'Stockholm', lat: 59.3, lng: 18.1 }),
    ).toEqual({ kind: 'city', city: 'Stockholm' })
  })

  it('reads coordinates with no city as Near Me', () => {
    expect(cityFilterLabel({ lat: 59.3, lng: 18.1 })).toEqual({
      kind: 'nearMe',
    })
  })

  it('says Anywhere with no location, or only half of one', () => {
    expect(cityFilterLabel({})).toEqual({ kind: 'anywhere' })
    expect(cityFilterLabel({ lat: 59.3 })).toEqual({ kind: 'anywhere' })
  })
})

describe('cityFilterRoute', () => {
  it('filters the feed or map being looked at', () => {
    expect(cityFilterRoute('/', true)).toBe('/')
    expect(cityFilterRoute('/map', true)).toBe('/map')
    expect(cityFilterRoute('/map', false)).toBe('/map')
    expect(cityFilterRoute('/events', true)).toBe('/events')
  })

  it('sends a signed-out landing page to all events, which has a feed to filter', () => {
    expect(cityFilterRoute('/', false)).toBe('/events')
  })

  it('sends pages with no feed of their own to all events', () => {
    expect(cityFilterRoute('/saved', true)).toBe('/events')
    expect(cityFilterRoute('/venues/did:plc:a', false)).toBe('/events')
  })
})

describe('tagParam', () => {
  it('reads one tag or several, deduped by stored identity', () => {
    expect(tagParam('dance')).toEqual(['dance'])
    expect(tagParam(['dance', ' Music ', 'DANCE'])).toEqual(['dance', 'Music'])
  })

  it('reads nothing selected as absent', () => {
    expect(tagParam(undefined)).toBeUndefined()
    expect(tagParam([])).toBeUndefined()
    expect(tagParam(['', 'all', null])).toBeUndefined()
  })

  it('bounds a list from a URL', () => {
    const many = Array.from({ length: 200 }, (_, i) => `t${i}`)
    expect(tagParam(many)).toHaveLength(50)
  })
})

describe('toggleTag', () => {
  it('adds a tag to the selection', () => {
    expect(toggleTag(['dance'], 'music')).toEqual(['dance', 'music'])
    expect(toggleTag(undefined, 'music')).toEqual(['music'])
  })

  it('removes a selected one, whatever its case', () => {
    expect(toggleTag(['dance', 'music'], 'DANCE')).toEqual(['music'])
  })

  it('leaves nothing selected as absent, so the URL comes clean', () => {
    expect(toggleTag(['dance'], 'dance')).toBeUndefined()
  })
})

describe('facetValueMatches', () => {
  it('is the as-you-type predicate the city picker narrows by', () => {
    expect(facetValueMatches('Gothenburg', 'goth')).toBe(true)
    expect(facetValueMatches('Bergen', 'berl')).toBe(false)
    // Any token may carry the prefix, diacritics fold, and an empty query
    // matches everything — so a merged list under no query keeps all of it.
    expect(facetValueMatches('Los Angeles', 'angel')).toBe(true)
    expect(facetValueMatches('Malmö', 'malmo')).toBe(true)
    expect(facetValueMatches('Oslo', '')).toBe(true)
  })
})

describe('cityKey', () => {
  it('calls the same city by one name whatever the spelling', () => {
    expect(cityKey('Malmö')).toBe(cityKey('Malmo'))
    expect(cityKey('Malmö')).toBe(cityKey('malmö'))
    expect(cityKey('New York')).toBe(cityKey('new  york'))
    expect(cityKey('St. Louis')).toBe(cityKey('St Louis'))
  })

  it('keeps different cities apart', () => {
    expect(cityKey('Oslo')).not.toBe(cityKey('Osло'))
    expect(cityKey('New York')).not.toBe(cityKey('York'))
  })

  it('keeps names with no ASCII of their own apart', () => {
    // tokenize keeps only [a-z0-9], so these all fold to the empty string —
    // which would make every one of them the same city, and tick them all at
    // once in the picker.
    expect(cityKey('Москва')).not.toBe(cityKey('東京'))
    expect(cityKey('東京')).not.toBe('')
    // Still case- and space-folded on that fallback.
    expect(cityKey(' Москва ')).toBe(cityKey('москва'))
  })
})

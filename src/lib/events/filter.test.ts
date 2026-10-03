import { describe, expect, it } from 'vitest'
import {
  collectFacetOptions,
  collectModes,
  filterEvents,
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
    expect(filterEvents(all, { lat: '52.5', lng: '13.45' })).toEqual([berlin])
    // Huge radius covers both geo-tagged events.
    expect(
      filterEvents(all, { lat: '52.5', lng: '13.45', radius: '2000' }),
    ).toEqual([berlin, stockholm])
  })

  it('ignores invalid geo params', () => {
    expect(filterEvents(all, { lat: 'abc', lng: '13.45' })).toEqual(all)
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

describe('collectModes', () => {
  it('collects the distinct modes', () => {
    expect(collectModes(all)).toEqual(['virtual'])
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

  it('drops non-string and empty params', () => {
    const out = toEventFilters({
      q: 42,
      location: '',
      mode: '   ',
      tag: null,
      artist: ['x'],
      lat: '52.5',
    })
    expect(out.q).toBeUndefined()
    expect(out.location).toBeUndefined()
    expect(out.mode).toBeUndefined()
    expect(out.tag).toBeUndefined()
    expect(out.artist).toBeUndefined()
    expect(out.lat).toBe('52.5')
  })
})

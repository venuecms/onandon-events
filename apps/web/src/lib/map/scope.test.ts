import { describe, expect, it } from 'vitest'
import { LOCATION_FILTER_KEYS } from '#/lib/events/filter'
import {
  mapFilters,
  mapScopeDid,
  mapScopeParams,
  mapScopeToggle,
  toMapSearch,
} from './scope'

describe('toMapSearch', () => {
  it('reads the flag however the router parsed it', () => {
    for (const value of [true, 1, '1', 'true']) {
      expect(toMapSearch({ following: value }).following).toBe(true)
    }
  })

  it('leaves the flag unset for anything else', () => {
    for (const value of [undefined, false, 0, '', 'no', 'Following', [1]]) {
      expect(toMapSearch({ following: value }).following).toBeUndefined()
    }
  })

  it('keeps the URL filters', () => {
    expect(
      toMapSearch({ q: 'drone', tag: 'noise', following: 1 }),
    ).toMatchObject({
      q: 'drone',
      tag: ['noise'],
      following: true,
    })
  })

  // The flag the first cut of this page shipped with, now the default.
  it('ignores the retired flag rather than narrowing on it', () => {
    const search = toMapSearch({ all: 1 })
    expect(Object.keys(search)).not.toContain('all')
    expect(search.following).toBeUndefined()
  })

  // VEN-1085: the map's validator stands in for toUrlFilters, so it owes the
  // same promise.
  it('admits no geo param', () => {
    const search = toMapSearch({
      following: 1,
      lat: 59.3293,
      lng: 18.0686,
      radius: 25,
      city: 'Stockholm',
    })
    for (const name of LOCATION_FILTER_KEYS) {
      expect(Object.keys(search)).not.toContain(name)
    }
  })
})

describe('mapFilters', () => {
  it('drops the flag so it cannot reach the API query string', () => {
    const filters = mapFilters({
      q: 'drone',
      city: 'Stockholm',
      following: true,
    })
    expect(Object.keys(filters)).not.toContain('following')
    expect(filters).toEqual({ q: 'drone', city: 'Stockholm' })
  })
})

describe('mapScopeParams', () => {
  it('names the flag so a pre-hydration submit carries it', () => {
    expect(mapScopeParams({ following: true })).toEqual({ following: 'true' })
  })

  it('names nothing on the default map', () => {
    expect(mapScopeParams({ q: 'drone' })).toBeUndefined()
  })

  it('writes a value the validator reads back', () => {
    const carried = mapScopeParams({ following: true }) ?? {}
    expect(toMapSearch(carried).following).toBe(true)
  })
})

describe('mapScopeDid', () => {
  it('reads the default map as no viewer at all', () => {
    expect(mapScopeDid({}, 'did:plc:alpha')).toBeNull()
    expect(mapScopeDid({ q: 'drone' }, 'did:plc:alpha')).toBeNull()
  })

  it('keeps the viewer once the flag is on', () => {
    expect(mapScopeDid({ following: true }, 'did:plc:alpha')).toBe(
      'did:plc:alpha',
    )
  })

  it('has no viewer to keep for a signed-out one', () => {
    expect(mapScopeDid({ following: true }, null)).toBeNull()
  })
})

describe('mapScopeToggle', () => {
  it('offers the follows to a viewer seeing the whole index', () => {
    expect(mapScopeToggle({ q: 'drone' }, true)).toEqual({
      labelKey: 'map.scope.showFollowed',
      search: { q: 'drone', following: true },
    })
  })

  // Where the default map answers 'needs-location' and asks for one. Hiding it
  // there would hide the choice from a viewer who picked "anywhere".
  it('offers them with no filter in force', () => {
    expect(mapScopeToggle({}, true)?.labelKey).toBe('map.scope.showFollowed')
  })

  it('offers the way back once the flag is on', () => {
    const toggle = mapScopeToggle({ q: 'drone', following: true }, true)
    expect(toggle?.labelKey).toBe('map.scope.showAll')
    expect(toggle?.search.following).toBeUndefined()
    expect(toggle?.search.q).toBe('drone')
  })

  // A flagged read falls through to the public map where the follows have
  // nothing plottable. This link is the only thing that clears the flag, so it
  // is offered on that answer too — or the flag sticks through every later
  // navigation and narrows the map once a followed venue becomes plottable.
  it('offers the way back where the follows plotted nothing', () => {
    expect(mapScopeToggle({ following: true }, true)).toEqual({
      labelKey: 'map.scope.showAll',
      search: {},
    })
  })

  it('offers nothing to a signed-out viewer, who has no follows to show', () => {
    expect(mapScopeToggle({}, false)).toBeNull()
    expect(mapScopeToggle({ following: true }, false)).toBeNull()
  })

  // VEN-1085, where no source guard reaches: the link's search is built here,
  // not written as a literal in a route module.
  it('puts no geo param in the link, however the URL was typed', () => {
    const typed = toMapSearch({
      q: 'drone',
      lat: 59.3293,
      lng: 18.0686,
      radius: 25,
      city: 'Stockholm',
    })
    const toggles = [
      mapScopeToggle(typed, true),
      mapScopeToggle({ ...typed, following: true }, true),
    ]
    for (const toggle of toggles) {
      expect(toggle).not.toBeNull()
      for (const name of LOCATION_FILTER_KEYS) {
        expect(Object.keys(toggle?.search ?? {})).not.toContain(name)
      }
    }
  })
})

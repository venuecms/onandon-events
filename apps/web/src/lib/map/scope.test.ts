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
      expect(toMapSearch({ all: value }).all).toBe(true)
    }
  })

  it('leaves the flag unset for anything else', () => {
    for (const value of [undefined, false, 0, '', 'no', 'All', [1]]) {
      expect(toMapSearch({ all: value }).all).toBeUndefined()
    }
  })

  it('keeps the URL filters', () => {
    expect(toMapSearch({ q: 'drone', tag: 'noise', all: 1 })).toMatchObject({
      q: 'drone',
      tag: ['noise'],
      all: true,
    })
  })

  // VEN-1085: the map's validator stands in for toUrlFilters, so it owes the
  // same promise.
  it('admits no geo param', () => {
    const search = toMapSearch({
      all: 1,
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
    const filters = mapFilters({ q: 'drone', city: 'Stockholm', all: true })
    expect(Object.keys(filters)).not.toContain('all')
    expect(filters).toEqual({ q: 'drone', city: 'Stockholm' })
  })
})

describe('mapScopeParams', () => {
  it('names the flag so a pre-hydration submit carries it', () => {
    expect(mapScopeParams({ all: true })).toEqual({ all: 'true' })
  })

  it('names nothing on the followed map', () => {
    expect(mapScopeParams({ q: 'drone' })).toBeUndefined()
  })

  it('writes a value the validator reads back', () => {
    const carried = mapScopeParams({ all: true }) ?? {}
    expect(toMapSearch(carried).all).toBe(true)
  })
})

describe('mapScopeDid', () => {
  it('reads the public map as no viewer at all', () => {
    expect(mapScopeDid({ all: true }, 'did:plc:alpha')).toBeNull()
  })

  it('keeps the viewer otherwise', () => {
    expect(mapScopeDid({}, 'did:plc:alpha')).toBe('did:plc:alpha')
    expect(mapScopeDid({}, null)).toBeNull()
  })
})

describe('mapScopeToggle', () => {
  it('offers the whole index to a viewer seeing only their follows', () => {
    expect(mapScopeToggle('followed', { q: 'drone' }, true)).toEqual({
      labelKey: 'map.scope.showAll',
      search: { q: 'drone', all: true },
    })
  })

  // Where the public map will answer 'needs-location' and ask for one. Hiding
  // it there would hide the choice from a viewer who picked "anywhere".
  it('offers it with no filter in force', () => {
    expect(mapScopeToggle('followed', {}, true)?.labelKey).toBe(
      'map.scope.showAll',
    )
  })

  it('offers the way back once the flag is on', () => {
    const toggle = mapScopeToggle('all', { q: 'drone', all: true }, true)
    expect(toggle?.labelKey).toBe('map.scope.showFollowed')
    expect(toggle?.search.all).toBeUndefined()
    expect(toggle?.search.q).toBe('drone')
  })

  // The flag answers 'needs-location' too, so the link out of it is the only
  // way back short of editing the URL.
  it('offers the way back from a flagged map with nothing to plot', () => {
    expect(
      mapScopeToggle('needs-location', { all: true }, true)?.labelKey,
    ).toBe('map.scope.showFollowed')
  })

  it('offers nothing to a signed-out viewer, who already sees every event', () => {
    expect(mapScopeToggle('followed', {}, false)).toBeNull()
    expect(mapScopeToggle('all', { all: true }, false)).toBeNull()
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
      mapScopeToggle('followed', typed, true),
      mapScopeToggle('all', { ...typed, all: true }, true),
    ]
    for (const toggle of toggles) {
      expect(toggle).not.toBeNull()
      for (const name of LOCATION_FILTER_KEYS) {
        expect(Object.keys(toggle?.search ?? {})).not.toContain(name)
      }
    }
  })

  // A viewer whose follows have nothing plottable is already on the public
  // map; naming it a choice would suggest the other half exists.
  it('offers nothing where the public map is the only one', () => {
    expect(mapScopeToggle('all', { q: 'drone' }, true)).toBeNull()
    expect(mapScopeToggle('needs-location', {}, true)).toBeNull()
  })
})

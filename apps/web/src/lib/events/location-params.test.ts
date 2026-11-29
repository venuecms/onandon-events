import { describe, expect, it } from 'vitest'
import {
  hasLocationParams,
  locationParamScrub,
  scrubLocationParams,
  withoutLocationParams,
} from './location-params'
import { LOCATION_FILTER_KEYS } from './filter'

type ThrownRedirect = {
  options: { to?: string; search?: unknown; replace?: boolean }
}

function thrownBy(run: () => void): ThrownRedirect | null {
  try {
    run()
    return null
  } catch (error) {
    return error as ThrownRedirect
  }
}

describe('location params in a URL (VEN-1085)', () => {
  it('reads the same key list the filters use', () => {
    expect([...LOCATION_FILTER_KEYS]).toEqual(['lat', 'lng', 'radius', 'city'])
  })

  it('recognizes a legacy link by any one of them', () => {
    expect(hasLocationParams({ lat: 59.33, lng: 18.06 })).toBe(true)
    expect(hasLocationParams({ city: 'Stockholm' })).toBe(true)
    expect(hasLocationParams({ radius: 25 })).toBe(true)
    expect(hasLocationParams({ lat: 59.33 })).toBe(true)
  })

  it('leaves a URL that carries none alone', () => {
    expect(hasLocationParams({ q: 'drone', tag: 'noise' })).toBe(false)
    expect(hasLocationParams({})).toBe(false)
  })

  it('survives whatever the URL actually carries', () => {
    expect(hasLocationParams(undefined)).toBe(false)
    expect(hasLocationParams(null)).toBe(false)
    expect(hasLocationParams('lat=59.33')).toBe(false)
    expect(withoutLocationParams(undefined)).toEqual({})
  })

  it('keeps every other param, filter or not', () => {
    expect(
      withoutLocationParams({
        q: 'drone',
        tag: ['noise', 'ambient'],
        utm_source: 'bsky',
        lat: 59.33,
        lng: 18.06,
        radius: 25,
        city: 'Stockholm',
      }),
    ).toEqual({ q: 'drone', tag: ['noise', 'ambient'], utm_source: 'bsky' })
  })
})

describe('scrubbing the location off an arriving URL', () => {
  it('redirects to the same route without them, replacing the entry', () => {
    const redirect = thrownBy(() =>
      scrubLocationParams('/events', {
        q: 'drone',
        lat: 59.33,
        lng: 18.06,
        city: 'Stockholm',
      }),
    )
    expect(redirect?.options.to).toBe('/events')
    expect(redirect?.options.search).toEqual({ q: 'drone' })
    expect(redirect?.options.replace).toBe(true)
  })

  it('does nothing at all when there is nothing to scrub', () => {
    expect(thrownBy(() => scrubLocationParams('/events', { q: 'drone' }))).toBe(
      null,
    )
    expect(
      thrownBy(() => scrubLocationParams('/map', { tag: 'noise' })),
    ).toBeNull()
  })

  it('wires a route up by its own path', () => {
    const redirect = thrownBy(() =>
      locationParamScrub('/map')({ location: { search: { lat: 59.33 } } }),
    )
    expect(redirect?.options.to).toBe('/map')
    expect(redirect?.options.search).toEqual({})
  })
})

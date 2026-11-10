import { describe, expect, it } from 'vitest'
import {
  hasLocationParams,
  locationParamScrub,
  scrubLocationParams,
  withoutLocationParams,
} from './location-params'
import { LOCATION_FILTER_KEYS } from './filter'

// A thrown redirect, as the router hands it to the route: it carries the
// destination and the search on `options`.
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
    // One list for both halves of the rule: the keys a filter set holds the
    // location in are the params a URL held it in, so a key added to one
    // cannot be forgotten by the other.
    expect([...LOCATION_FILTER_KEYS]).toEqual(['lat', 'lng', 'radius', 'city'])
  })

  it('recognizes a legacy link by any one of them', () => {
    expect(hasLocationParams({ lat: 59.33, lng: 18.06 })).toBe(true)
    expect(hasLocationParams({ city: 'Stockholm' })).toBe(true)
    expect(hasLocationParams({ radius: 25 })).toBe(true)
    // A half-specified pair is still a leak: `?lat=` alone narrows nothing,
    // but it is a coordinate in a shared link all the same.
    expect(hasLocationParams({ lat: 59.33 })).toBe(true)
  })

  it('leaves a URL that carries none alone', () => {
    expect(hasLocationParams({ q: 'drone', tag: 'noise' })).toBe(false)
    expect(hasLocationParams({})).toBe(false)
  })

  it('survives whatever the URL actually carries', () => {
    // This runs in beforeLoad on the app's highest-traffic paths, where the
    // parsed search of a hand-typed URL can be anything at all.
    expect(hasLocationParams(undefined)).toBe(false)
    expect(hasLocationParams(null)).toBe(false)
    expect(hasLocationParams('lat=59.33')).toBe(false)
    expect(withoutLocationParams(undefined)).toEqual({})
  })

  it('keeps every other param, filter or not', () => {
    // The validated search holds only filter keys, so rebuilding the query
    // string from it would drop `?utm_source=` — which is a tracked visit
    // somebody is counting, not ours to lose.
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
    // `replace`, or Back lands on the URL the coordinates came in on and
    // bounces forward again — with them in the address bar in between.
    expect(redirect?.options.replace).toBe(true)
  })

  it('does nothing at all when there is nothing to scrub', () => {
    // Which is also what stops the redirect looping: the URL it redirects to
    // carries none, so the second pass through here returns.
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

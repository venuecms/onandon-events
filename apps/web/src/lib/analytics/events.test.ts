import { describe, expect, it } from 'vitest'
import { FACET_VALUE_MAX, filterProperties } from './events'
import { DEFAULT_RADIUS_KM } from '#/lib/events/filter'

describe('filterProperties', () => {
  it('reports an unfiltered feed as such', () => {
    expect(filterProperties({})).toEqual({
      filter_count: 0,
      has_query: false,
      query_length: 'none',
    })
  })

  it('carries the facet values, which are the point of the event', () => {
    expect(
      filterProperties({ tag: ['jazz'], artist: 'Jon Fält', mode: 'inperson' }),
    ).toEqual({
      tag: 'jazz',
      artist: 'Jon Fält',
      mode: 'inperson',
      filter_count: 3,
      has_query: false,
      query_length: 'none',
    })
  })

  it('ignores a city with no coordinates, as the feed does', () => {
    expect(filterProperties({ city: 'Berlin' })).toEqual({
      filter_count: 0,
      has_query: false,
      query_length: 'none',
    })
  })

  it('reports the free-text query by shape, never by content', () => {
    const props = filterProperties({ q: 'leonard cohen tribute' })
    expect(props.has_query).toBe(true)
    expect(props.query_length).toBe('long')
    expect(props).not.toHaveProperty('q')
    expect(JSON.stringify(props)).not.toContain('cohen')
  })

  it('buckets query length coarsely enough that typing is not a histogram', () => {
    expect(filterProperties({ q: 'a' }).query_length).toBe('short')
    expect(filterProperties({ q: 'abc' }).query_length).toBe('short')
    expect(filterProperties({ q: 'abcd' }).query_length).toBe('medium')
    expect(filterProperties({ q: 'a'.repeat(10) }).query_length).toBe('medium')
    expect(filterProperties({ q: 'a'.repeat(11) }).query_length).toBe('long')
  })

  it('counts geo as one filter and carries the radius actually applied', () => {
    expect(filterProperties({ lat: 52.5, lng: 13.4, city: 'Berlin' })).toEqual({
      city: 'Berlin',
      geo: true,
      radius_km: DEFAULT_RADIUS_KM,
      filter_count: 1,
      has_query: false,
      query_length: 'none',
    })
    expect(
      filterProperties({ lat: 52.5, lng: 13.4, radius: 25 }).radius_km,
    ).toBe(25)
  })

  it('ignores a half-specified geo filter, as the feed does', () => {
    const props = filterProperties({ lat: 52.5 })
    expect(props.geo).toBeUndefined()
    expect(props.radius_km).toBeUndefined()
    expect(props.filter_count).toBe(0)
  })

  it('caps a facet value, because the URL is not a closed set in practice', () => {
    const long = 'x'.repeat(FACET_VALUE_MAX + 50)
    expect(filterProperties({ tag: [long] }).tag).toHaveLength(FACET_VALUE_MAX)
  })
})

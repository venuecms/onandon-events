import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import {
  cameraFitKey,
  mapFitToken,
  pinLabel,
  pinsBounds,
  toMapPins,
  toMapPoints,
} from './points'
import type { VenueEvent } from '#/lib/events/types'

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

const berghain = makeEvent({
  rkey: 'berghain',
  name: 'Berlin Noise Night',
  startsAt: '2026-10-10T20:00:00.000Z',
  endsAt: '2026-10-11T04:00:00.000Z',
  locations: [
    { name: 'Berghain', locality: 'Berlin', country: 'DE' },
    { latitude: '52.5111', longitude: '13.4432' },
  ],
  tags: ['drone', 'techno'],
})

const berghainLater = makeEvent({
  rkey: 'berghain-2',
  name: 'Another Berghain Night',
  startsAt: '2026-10-17T20:00:00.000Z',
  locations: [
    { name: 'Berghain', locality: 'Berlin', country: 'DE' },
    { latitude: '52.5111', longitude: '13.4432' },
  ],
})

const stockholm = makeEvent({
  rkey: 'sthlm',
  name: 'Stockholm Show',
  locations: [
    {
      name: 'Fylkingen',
      locality: 'Stockholm',
      country: 'SE',
      latitude: '59.315',
      longitude: '18.032',
    },
  ],
})

describe('pinLabel', () => {
  it('names the event and venue for a lone pin', () => {
    const [pin] = toMapPins(toMapPoints([berghain]))
    expect(pinLabel(t, pin)).toBe('Berlin Noise Night, Berghain, Berlin, DE')
  })

  it('counts the events for a shared pin', () => {
    const [pin] = toMapPins(toMapPoints([berghain, berghainLater]))
    expect(pinLabel(t, pin)).toBe('2 events at Berghain, Berlin, DE')
  })

  it('stays readable when the record names no venue', () => {
    const anonymous = makeEvent({
      rkey: 'anon',
      name: 'Secret Show',
      locations: [{ latitude: '52.4', longitude: '13.1' }],
    })
    const [pin] = toMapPins(toMapPoints([anonymous]))
    expect(pinLabel(t, pin)).toBe('Secret Show')
  })
})

describe('mapFitToken', () => {
  const filters = { q: 'jazz' }

  it('reads a scope change as a new request', () => {
    expect(mapFitToken(null, filters)).not.toBe(
      mapFitToken('did:plc:alice', filters),
    )
  })

  it('reads a filter change as a new request', () => {
    expect(mapFitToken(null, filters)).not.toBe(mapFitToken(null, { q: 'ska' }))
  })

  it('reads the same request as the same one', () => {
    expect(mapFitToken(null, filters)).toBe(mapFitToken(null, { q: 'jazz' }))
  })
})

describe('cameraFitKey', () => {
  const bounds = { west: 18, south: 59, east: 19, north: 60 }

  it('holds the camera while the pins are still the previous filter', () => {
    expect(cameraFitKey('{"q":"jazz"}', bounds, true)).toBeNull()
    expect(cameraFitKey('{"q":"jazz"}', null, true)).toBeNull()
  })

  it('asks for a fit once the new filter has its own pins', () => {
    expect(cameraFitKey('{"q":"jazz"}', bounds, false)).toBe('{"q":"jazz"}')
  })

  it('treats every filter with no pins as the same empty view', () => {
    expect(cameraFitKey('{"q":"a"}', null, false)).toBe('empty')
    expect(cameraFitKey('{"q":"b"}', null, false)).toBe('empty')
  })
})

describe('pinsBounds', () => {
  it('is null with nothing to frame', () => {
    expect(pinsBounds([])).toBeNull()
  })

  it('spans every pin', () => {
    const pins = toMapPins(toMapPoints([berghain, stockholm]))
    expect(pinsBounds(pins)).toEqual({
      west: 13.4432,
      south: 52.5111,
      east: 18.032,
      north: 59.315,
    })
  })

  it('collapses to a point for a single pin', () => {
    const pins = toMapPins(toMapPoints([stockholm]))
    expect(pinsBounds(pins)).toEqual({
      west: 18.032,
      south: 59.315,
      east: 18.032,
      north: 59.315,
    })
  })
})

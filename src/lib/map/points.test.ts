import { describe, expect, it } from 'vitest'
import {
  cameraFitKey,
  pinKey,
  pinLabel,
  pinsBounds,
  toMapEventsPayload,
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

const online = makeEvent({
  rkey: 'virt',
  name: 'Online Stream',
  mode: 'virtual',
})

describe('toMapPoints', () => {
  it('projects the feed fields a map card needs', () => {
    expect(toMapPoints([berghain], 10)).toEqual([
      {
        uri: berghain.uri,
        did: 'did:plc:test',
        rkey: 'berghain',
        name: 'Berlin Noise Night',
        startsAt: '2026-10-10T20:00:00.000Z',
        endsAt: '2026-10-11T04:00:00.000Z',
        venue: 'Berghain, Berlin, DE',
        tags: ['drone', 'techno'],
        lat: 52.5111,
        lng: 13.4432,
      },
    ])
  })

  it('drops events with no coordinates anywhere', () => {
    expect(toMapPoints([online], 10)).toEqual([])
  })

  it('takes coordinates from a sibling location entry', () => {
    // Venue name and coordinates routinely live in separate location
    // entries of the same record.
    const [point] = toMapPoints([berghain], 10)
    expect(point.lat).toBe(52.5111)
    expect(point.venue).toBe('Berghain, Berlin, DE')
  })

  it('rejects coordinates outside the WGS84 range', () => {
    // maplibre throws on an out-of-range latitude, which would take the
    // whole map down with it — one bad record must not do that.
    const bogus = makeEvent({
      rkey: 'bogus',
      locations: [{ latitude: '952.5', longitude: '13.4' }],
    })
    const swapped = makeEvent({
      rkey: 'swapped',
      locations: [{ latitude: '13.4', longitude: '913.4' }],
    })
    expect(toMapPoints([bogus, swapped], 10)).toEqual([])
  })

  it('keeps the null island out of the map', () => {
    // 0,0 is overwhelmingly a missing-coordinate sentinel, not the Gulf of
    // Guinea; plotting it drags fitBounds across the Atlantic.
    const nullIsland = makeEvent({
      rkey: 'zero',
      locations: [{ latitude: '0', longitude: '0' }],
    })
    expect(toMapPoints([nullIsland], 10)).toEqual([])
  })

  it('plots the coordinate nearest the geo filter, not the first one', () => {
    // The geo filter admits an event when ANY of its locations is in range.
    // Pinning the first one would put this event in Stockholm for a search
    // centred on Berlin, and drag the camera there with it.
    const twoVenues = makeEvent({
      rkey: 'tour',
      name: 'Tour Date',
      locations: [
        { name: 'Fylkingen', latitude: '59.315', longitude: '18.032' },
        { name: 'Berghain', latitude: '52.5111', longitude: '13.4432' },
      ],
    })
    expect(toMapPoints([twoVenues], 10)[0]).toMatchObject({ lat: 59.315 })
    expect(
      toMapPoints([twoVenues], 10, { lat: 52.52, lng: 13.405 })[0],
    ).toMatchObject({ lat: 52.5111, lng: 13.4432 })
  })

  it('names the venue the pin stands on, not the event-wide first one', () => {
    // The card heading and the marker's accessible name both read this, so a
    // Berlin pin captioned "Fylkingen, Stockholm" is wrong twice over.
    const twoVenues = makeEvent({
      rkey: 'tour',
      locations: [
        {
          name: 'Fylkingen',
          locality: 'Stockholm',
          latitude: '59.315',
          longitude: '18.032',
        },
        {
          name: 'Berghain',
          locality: 'Berlin',
          latitude: '52.5111',
          longitude: '13.4432',
        },
      ],
    })
    expect(
      toMapPoints([twoVenues], 10, { lat: 52.52, lng: 13.405 })[0].venue,
    ).toBe('Berghain, Berlin')
  })

  it('falls back to the event label when the matched entry is unnamed', () => {
    // Coordinates routinely sit in an entry of their own with no name; the
    // pin still has to be captioned.
    expect(toMapPoints([berghain], 10)[0].venue).toBe('Berghain, Berlin, DE')
  })

  it('caps the number of points, keeping the feed order', () => {
    const points = toMapPoints([berghain, stockholm, berghainLater], 2)
    expect(points.map((p) => p.rkey)).toEqual(['berghain', 'sthlm'])
  })

  it('counts coordless events against neither the cap nor the result', () => {
    const points = toMapPoints([online, berghain, online, stockholm], 2)
    expect(points.map((p) => p.rkey)).toEqual(['berghain', 'sthlm'])
  })
})

describe('toMapPins', () => {
  it('collapses events sharing a coordinate into one pin', () => {
    const pins = toMapPins(
      toMapPoints([berghain, stockholm, berghainLater], 10),
    )
    expect(pins).toHaveLength(2)
    expect(pins[0].events.map((e) => e.rkey)).toEqual([
      'berghain',
      'berghain-2',
    ])
    expect(pins[1].events.map((e) => e.rkey)).toEqual(['sthlm'])
  })

  it('keeps pins in feed order of first appearance', () => {
    // The caller hands over the feed's own ordering (soonest first), so a
    // pin's position is its first event's position.
    const pins = toMapPins(toMapPoints([stockholm, berghain], 10))
    expect(pins.map((p) => p.events[0].rkey)).toEqual(['sthlm', 'berghain'])
  })

  it('keys pins by rounded coordinate so float noise cannot split a venue', () => {
    const drifted = makeEvent({
      rkey: 'drift',
      locations: [{ latitude: '52.51110000001', longitude: '13.44320000001' }],
    })
    const pins = toMapPins(toMapPoints([berghain, drifted], 10))
    expect(pins).toHaveLength(1)
    expect(pins[0].key).toBe(pinKey(52.5111, 13.4432))
  })

  it('merges one venue geocoded two slightly different ways', () => {
    // Real case: c-base in Berlin is published both from a street address
    // and from a point, a few metres apart. Two pins that close overlap on
    // screen and the lower one can never be clicked.
    const otherGeocoder = makeEvent({
      rkey: 'other-geocoder',
      locations: [{ latitude: '52.51113', longitude: '13.44324' }],
    })
    expect(toMapPins(toMapPoints([berghain, otherGeocoder], 10))).toHaveLength(
      1,
    )
  })

  it('does not merge distinct nearby venues', () => {
    const nearby = makeEvent({
      rkey: 'nearby',
      locations: [{ latitude: '52.5121', longitude: '13.4442' }],
    })
    expect(toMapPins(toMapPoints([berghain, nearby], 10))).toHaveLength(2)
  })
})

describe('toMapEventsPayload', () => {
  it('reports matched, plottable and plotted separately', () => {
    const matched = [berghain, online, stockholm, berghainLater]
    const payload = toMapEventsPayload(
      matched,
      { total: 7700, matched: 4, plottable: 3, modes: [] },
      10,
    )
    expect(payload).toMatchObject({
      total: 7700,
      matched: 4,
      plottable: 3,
      plotted: 3,
    })
    expect(payload.pins).toHaveLength(2)
  })

  it('counts plottable events the cap left off the map', () => {
    const payload = toMapEventsPayload(
      [berghain, stockholm],
      { total: 2, matched: 2, plottable: 2, modes: [] },
      1,
    )
    expect(payload).toMatchObject({ matched: 2, plottable: 2, plotted: 1 })
  })

  it('passes the store-wide mode set through, not one from the matches', () => {
    // With mode=virtual applied, the matches hold only virtual events. Modes
    // derived from them would collapse the picker to the one already
    // selected, so the payload carries the index-wide set the feed also
    // reads (loadModes) and never recomputes it from the matches.
    expect(
      toMapEventsPayload([online], {
        total: 2,
        matched: 1,
        plottable: 0,
        modes: ['inperson', 'virtual'],
      }).modes,
    ).toEqual(['inperson', 'virtual'])
  })

  it('is empty, not broken, with nothing to plot', () => {
    expect(
      toMapEventsPayload([online], {
        total: 1,
        matched: 1,
        plottable: 0,
        modes: [],
      }),
    ).toMatchObject({
      pins: [],
      matched: 1,
      plottable: 0,
      plotted: 0,
    })
  })
})

describe('pinLabel', () => {
  it('names the event and venue for a lone pin', () => {
    const [pin] = toMapPins(toMapPoints([berghain], 10))
    expect(pinLabel(pin)).toBe('Berlin Noise Night, Berghain, Berlin, DE')
  })

  it('counts the events for a shared pin', () => {
    const [pin] = toMapPins(toMapPoints([berghain, berghainLater], 10))
    expect(pinLabel(pin)).toBe('2 events at Berghain, Berlin, DE')
  })

  it('stays readable when the record names no venue', () => {
    const anonymous = makeEvent({
      rkey: 'anon',
      name: 'Secret Show',
      locations: [{ latitude: '52.4', longitude: '13.1' }],
    })
    const [pin] = toMapPins(toMapPoints([anonymous], 10))
    expect(pinLabel(pin)).toBe('Secret Show')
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
    const pins = toMapPins(toMapPoints([berghain, stockholm], 10))
    expect(pinsBounds(pins)).toEqual({
      west: 13.4432,
      south: 52.5111,
      east: 18.032,
      north: 59.315,
    })
  })

  it('collapses to a point for a single pin', () => {
    const pins = toMapPins(toMapPoints([stockholm], 10))
    expect(pinsBounds(pins)).toEqual({
      west: 18.032,
      south: 59.315,
      east: 18.032,
      north: 59.315,
    })
  })
})

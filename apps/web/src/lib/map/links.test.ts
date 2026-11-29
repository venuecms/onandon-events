import { describe, expect, it } from 'vitest'
import {
  addressLines,
  detectMapPlatform,
  headingPlace,
  mapHref,
  opensInNewTab,
} from './links'
import { addressText } from '#/lib/display'
import type { EventLocation } from '#/lib/events/types'

const FYLKINGEN: EventLocation = {
  name: 'Fylkingen',
  street: 'Torkel Knutssonsgatan 2',
  locality: 'Stockholm',
  postalCode: '118 25',
  country: 'SE',
}

describe('addressText', () => {
  it('reads in postal order, with the venue name leading', () => {
    expect(addressText(FYLKINGEN)).toBe(
      'Fylkingen, Torkel Knutssonsgatan 2, Stockholm, 118 25, SE',
    )
  })

  it('drops the fields a record left out', () => {
    expect(addressText({ name: 'c-base', locality: 'Berlin' })).toBe(
      'c-base, Berlin',
    )
  })

  it('is empty for a coordinate-only entry', () => {
    expect(addressText({ latitude: '59.3157', longitude: '18.0598' })).toBe('')
  })
})

describe('addressLines', () => {
  const GEO: EventLocation = { latitude: '59.3157', longitude: '18.0598' }
  const STOCKHOLM = { lat: 59.3157, lng: 18.0598 }
  const CBASE: EventLocation = {
    name: 'c-base',
    street: 'Rungestrasse 20',
    locality: 'Berlin',
  }
  const CBASE_GEO: EventLocation = {
    latitude: '52.5022',
    longitude: '13.4244',
  }
  const BERLIN = { lat: 52.5022, lng: 13.4244 }
  const FULL = addressText(FYLKINGEN)

  const pin = (label: string, spot: { lat: number; lng: number }) =>
    expect.objectContaining({
      label,
      map: { label, ...spot },
    })
  const search = (label: string) =>
    expect.objectContaining({ label, map: { label } })
  const text = (label: string) => expect.objectContaining({ label, map: null })

  it('renders nothing for a record with no locations at all', () => {
    expect(addressLines([])).toEqual([])
  })

  it('renders no line for an unnamed geo entry', () => {
    expect(addressLines([GEO])).toEqual([])
  })

  it('keeps an entry that carries its own coordinate', () => {
    expect(addressLines([{ ...FYLKINGEN, ...GEO }])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })

  it('lends an unnamed coordinate to the one line that renders', () => {
    expect(addressLines([FYLKINGEN, GEO])).toEqual([pin(FULL, STOCKHOLM)])
  })

  it('treats coordinates within ten metres as one spot', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '59.31571', longitude: '18.05982' },
        { latitude: '59.31573', longitude: '18.05981' },
      ]),
    ).toEqual([pin(FULL, { lat: 59.31571, lng: 18.05982 })])
  })

  it('does not split a pair that straddles the map grid', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '59.31504999', longitude: '18.0598' },
        { latitude: '59.31505001', longitude: '18.0598' },
      ]),
    ).toEqual([pin(FULL, { lat: 59.31504999, lng: 18.0598 })])
  })

  it('sees a coordinate a wrapped bounding box would hide', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '-16.8', longitude: '179.99999' },
        { latitude: '-16.8', longitude: '-179.99999' },
        { latitude: '-16.8', longitude: '0' },
      ]),
    ).toEqual([search(FULL)])
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '-16.8', longitude: '179.99999' },
        { latitude: '-16.8', longitude: '-179.99999' },
      ]),
    ).toEqual([pin(FULL, { lat: -16.8, lng: 179.99999 })])
  })

  it('does not let the fold collapse a pool the dedup then chains off', () => {
    const south = { latitude: '59.31562', longitude: '18.0598' }
    const middle = { latitude: '59.31570', longitude: '18.0598' }
    const north = { latitude: '59.31578', longitude: '18.0598' }
    expect(addressLines([FYLKINGEN, south, middle, north])).toEqual([
      search(FULL),
    ])
    expect(
      addressLines([
        { ...FYLKINGEN, ...middle },
        { name: 'Fylkingen', ...south },
        { ...FYLKINGEN, ...north },
      ]),
    ).toEqual([search(FULL)])
  })

  it('bounds the whole pool, not each step that adds to it', () => {
    const spread = Array.from({ length: 11 }, (_, i) => ({
      name: 'Fylkingen',
      latitude: `${55 + i}`,
      longitude: '18.0598',
    }))
    expect(addressLines([FYLKINGEN, ...spread])).toEqual([search(FULL)])
  })

  it('bounds the comparison by distinct coordinate, not by entry', () => {
    const repeated = Array.from({ length: 20 }, () => GEO)
    expect(addressLines([FYLKINGEN, ...repeated])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
    const scattered = Array.from({ length: 9 }, (_, i) => ({
      latitude: `${55 + i}`,
      longitude: '18.0598',
    }))
    expect(addressLines([FYLKINGEN, ...scattered])).toEqual([search(FULL)])
  })

  it('counts distinct coordinates at the precision it sends', () => {
    const agreeing = Array.from({ length: 9 }, (_, i) => ({
      name: 'Fylkingen',
      latitude: `59.31570000${i}`,
      longitude: '18.0598',
    }))
    expect(addressLines([FYLKINGEN, ...agreeing])).toEqual([
      pin(FULL, { lat: 59.3157, lng: 18.0598 }),
    ])
  })

  it('folds a named geo entry whose name differs only in case', () => {
    expect(addressLines([FYLKINGEN, { name: 'fylkingen', ...GEO }])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })

  it('judges every pair, not each coordinate against the first', () => {
    // ~9 m of latitude each step, so the ends are ~18 m apart.
    const south = { latitude: '59.31562', longitude: '18.0598' }
    const middle = { latitude: '59.31570', longitude: '18.0598' }
    const north = { latitude: '59.31578', longitude: '18.0598' }
    for (const order of [
      [south, middle, north],
      [middle, south, north],
      [north, middle, south],
    ]) {
      expect(addressLines([FYLKINGEN, ...order])).toEqual([search(FULL)])
    }
  })

  it('searches the text when no coordinate is plottable', () => {
    expect(
      addressLines([FYLKINGEN, { latitude: '0', longitude: '0' }]),
    ).toEqual([search(FULL)])
    expect(
      addressLines([FYLKINGEN, { latitude: '95', longitude: '18' }]),
    ).toEqual([search(FULL)])
  })

  it('does not link a line that is nothing but a name', () => {
    expect(addressLines([{ name: 'Jitsi' }])).toEqual([text('Jitsi')])
    expect(
      addressLines([{ name: 'Jitsi', uri: 'https://meet.example.org/drone' }]),
    ).toEqual([text('Jitsi')])
  })

  it('draws no line for an entry that is only an identifier', () => {
    expect(
      addressLines([{ fsqPlaceId: '4b05' }, { h3: '8a194ad3056ffff' }]),
    ).toEqual([])
  })

  it('does not link an entry that is a country and nothing else', () => {
    expect(addressLines([{ country: 'SE' }])).toEqual([text('SE')])
    for (const l of [
      { name: 'Fylkingen', country: 'SE' },
      { region: 'Skåne', country: 'SE' },
      { locality: 'Stockholm', country: 'SE' },
      { postalCode: '118 25', country: 'SE' },
      { name: 'Berghain', region: 'Berlin', country: 'DE' },
    ]) {
      expect(addressLines([l])).toEqual([search(addressText(l))])
    }
  })

  it('treats a coordinate no map can be sent as absent', () => {
    // 11 cm off Null Island, which rounds onto the 0,0 sentinel.
    const atlantic = { latitude: '0.0000001', longitude: '0.0000002' }
    expect(addressLines([{ name: 'Jitsi' }, atlantic])).toEqual([text('Jitsi')])
    expect(addressLines([FYLKINGEN, atlantic])).toEqual([search(FULL)])
  })

  it('pools the address-ness of two copies of one line', () => {
    const lines = [
      addressLines([{ name: 'Stockholm' }, { locality: 'Stockholm' }]),
      addressLines([{ locality: 'Stockholm' }, { name: 'Stockholm' }]),
    ]
    expect(lines).toEqual([[search('Stockholm')], [search('Stockholm')]])
  })

  it('still links a bare name that came with a coordinate', () => {
    expect(addressLines([{ name: 'Fylkingen', ...GEO }])).toEqual([
      pin('Fylkingen', STOCKHOLM),
    ])
  })

  it('lends a coordinate to the one line there is, whatever it says', () => {
    expect(addressLines([{ name: 'Jitsi' }, GEO])).toEqual([
      pin('Jitsi', STOCKHOLM),
    ])
    expect(addressLines([{ name: 'Fylkingen', country: 'SE' }, GEO])).toEqual([
      pin('Fylkingen, SE', STOCKHOLM),
    ])
  })

  it('lends nothing past a second line, whatever that line is', () => {
    expect(addressLines([FYLKINGEN, GEO, { name: 'Jitsi' }])).toEqual([
      search(FULL),
      text('Jitsi'),
    ])
    expect(addressLines([FYLKINGEN, { name: 'c-base' }, CBASE_GEO])).toEqual([
      search(FULL),
      text('c-base'),
    ])
  })

  it('lends an unnamed coordinate to nobody when two lines render', () => {
    expect(addressLines([FYLKINGEN, CBASE, CBASE_GEO])).toEqual([
      search(FULL),
      search(addressText(CBASE)),
    ])
  })

  it('lends nothing when the record disagrees about where it is', () => {
    expect(addressLines([FYLKINGEN, GEO, CBASE_GEO])).toEqual([search(FULL)])
  })

  it('drops a coordinate an unnamed geo entry disagrees with', () => {
    const NYC: EventLocation = { latitude: '40.7128', longitude: '-74.006' }
    expect(addressLines([{ ...FYLKINGEN, ...GEO }, NYC])).toEqual([
      search(FULL),
    ])
    expect(
      addressLines([FYLKINGEN, { name: 'Fylkingen', ...GEO }, NYC]),
    ).toEqual([search(FULL)])
    expect(addressLines([{ name: 'Fylkingen', ...GEO }, NYC])).toEqual([
      text('Fylkingen'),
    ])
  })

  it('folds a named geo entry into the address of the same name', () => {
    const named: EventLocation = { name: 'Fylkingen', ...GEO }
    expect(addressLines([FYLKINGEN, named])).toEqual([pin(FULL, STOCKHOLM)])
    expect(addressLines([named, FYLKINGEN])).toEqual([pin(FULL, STOCKHOLM)])
  })

  it('folds each named geo entry into its own venue', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        CBASE,
        { name: 'c-base', ...CBASE_GEO },
      ]),
    ).toEqual([pin(FULL, STOCKHOLM), pin(addressText(CBASE), BERLIN)])
  })

  it('folds nothing when two lines claim the same name', () => {
    const other: EventLocation = { name: 'Fylkingen', locality: 'Göteborg' }
    expect(
      addressLines([FYLKINGEN, other, { name: 'Fylkingen', ...GEO }]),
    ).toEqual([
      search(FULL),
      search(addressText(other)),
      pin('Fylkingen', STOCKHOLM),
    ])
  })

  it('keeps no coordinate when the repeats of a name disagree', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
      ]),
    ).toEqual([search(FULL)])
  })

  it('keeps no coordinate when the address and its geo half disagree', () => {
    expect(
      addressLines([
        { ...FYLKINGEN, ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
      ]),
    ).toEqual([search(FULL)])
  })

  it('folds into a repeated address line', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { ...FYLKINGEN },
        { name: 'Fylkingen', ...GEO },
      ]),
    ).toEqual([pin(FULL, STOCKHOLM)])
  })

  it('drops a coordinate that two copies of one line disagree on', () => {
    expect(
      addressLines([
        { ...FYLKINGEN, ...GEO },
        { ...FYLKINGEN, ...CBASE_GEO },
      ]),
    ).toEqual([search(FULL)])
  })

  it('lends nothing to a line whose own coordinates were contested', () => {
    const NYC: EventLocation = { latitude: '40.7128', longitude: '-74.006' }
    expect(
      addressLines([
        { ...FYLKINGEN, ...GEO },
        { ...FYLKINGEN, ...CBASE_GEO },
        NYC,
      ]),
    ).toEqual([search(FULL)])
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
        NYC,
      ]),
    ).toEqual([search(FULL)])
  })

  it('contests the label, not the entry that happened to host the fold', () => {
    expect(
      addressLines([
        { street: 'Torkel Knutssonsgatan 2', locality: 'Stockholm', ...GEO },
        { name: 'Torkel Knutssonsgatan 2', street: 'Stockholm' },
        {
          name: 'Torkel Knutssonsgatan 2',
          latitude: '40.7128',
          longitude: '-74.006',
        },
        { name: 'Torkel Knutssonsgatan 2', ...CBASE_GEO },
      ]),
    ).toEqual([search('Torkel Knutssonsgatan 2, Stockholm')])
  })

  it('lets no copy of a contested line restore its coordinate', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
        { ...FYLKINGEN, latitude: '40.7128', longitude: '-74.006' },
      ]),
    ).toEqual([search(FULL)])
  })

  it('deduplicates lines that read the same', () => {
    expect(addressLines([FYLKINGEN, { ...FYLKINGEN }])).toEqual([search(FULL)])
  })

  it('keeps the coordinate when the repeat is what left two lines', () => {
    expect(addressLines([FYLKINGEN, { ...FYLKINGEN }, GEO])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })

  it('takes the coordinate off whichever copy of a repeated line has one', () => {
    expect(addressLines([FYLKINGEN, { ...FYLKINGEN, ...GEO }])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })
})

describe('the heading line’s place', () => {
  it('names the record’s own location, with the map it opens', () => {
    expect(headingPlace(addressLines([FYLKINGEN]), 'FRIM')).toEqual({
      name: 'Fylkingen',
      map: { label: addressText(FYLKINGEN) },
    })
  })

  it('takes the coordinate the line carries, so the heading pins', () => {
    const lines = addressLines([
      FYLKINGEN,
      { name: 'Fylkingen', latitude: '59.3157', longitude: '18.0598' },
    ])
    expect(headingPlace(lines, null)?.map).toEqual({
      label: addressText(FYLKINGEN),
      lat: 59.3157,
      lng: 18.0598,
    })
  })

  it('names a place with no map, rather than linking nowhere', () => {
    expect(headingPlace(addressLines([{ name: 'Jitsi' }]), null)).toEqual({
      name: 'Jitsi',
      map: null,
    })
  })

  it('skips a line the record left unnamed', () => {
    const lines = addressLines([
      { street: 'Rungestrasse 20', locality: 'Berlin' },
      { name: 'c-base', street: 'Rungestrasse 20' },
    ])
    expect(headingPlace(lines, null)?.name).toBe('c-base')
  })

  it('names the place even when the publisher shares its name', () => {
    expect(headingPlace(addressLines([FYLKINGEN]), null)).toEqual({
      name: 'Fylkingen',
      map: { label: addressText(FYLKINGEN) },
    })
  })

  it('keeps the first place a record names', () => {
    const lines = addressLines([FYLKINGEN, { name: 'c-base' }])
    expect(headingPlace(lines, null)?.name).toBe('Fylkingen')
  })

  it('falls back to the publisher’s venue, with no map', () => {
    expect(headingPlace(addressLines([]), 'FRIM')).toEqual({
      name: 'FRIM',
      map: null,
    })
  })

  it('stands aside where the record locates the event but names no place', () => {
    for (const locations of [
      [{ street: 'Rungestrasse 20', locality: 'Berlin' }],
      [
        { street: 'Rungestrasse 20', locality: 'Berlin' },
        { street: 'Torkel Knutssonsgatan 2', locality: 'Stockholm' },
      ],
    ]) {
      // The fixture has to actually produce lines, or this passes on the
      // empty-record path instead of the one it is about.
      expect(addressLines(locations).length).toBeGreaterThan(0)
      expect(headingPlace(addressLines(locations), 'FRIM')).toBeNull()
    }
  })

  it('never links the fallback, not even to a record’s loose coordinate', () => {
    const lines = addressLines([{ latitude: '59.3157', longitude: '18.0598' }])
    expect(lines).toEqual([])
    expect(headingPlace(lines, 'FRIM')).toEqual({ name: 'FRIM', map: null })
  })

  it('keeps the first named place even when a later one has the map', () => {
    const lines = addressLines([{ name: 'Jitsi' }, FYLKINGEN])
    expect(headingPlace(lines, null)).toEqual({ name: 'Jitsi', map: null })
  })

  it('prints no place for a blank or missing fallback', () => {
    for (const fallback of [null, undefined, '', '   ']) {
      expect(headingPlace(addressLines([]), fallback)).toBeNull()
    }
    expect(headingPlace(addressLines([]), '  FRIM  ')).toEqual({
      name: 'FRIM',
      map: null,
    })
  })

  it('has no place at all when neither names one', () => {
    expect(
      headingPlace(addressLines([{ street: 'Rungestrasse 20' }]), null),
    ).toBeNull()
  })

  it('still credits the publisher where the record’s address is blank', () => {
    for (const locations of [
      [{ street: '   ' }],
      [{ locality: ' ', postalCode: '  ' }],
    ]) {
      expect(addressLines(locations)).toEqual([])
      expect(headingPlace(addressLines(locations), 'FRIM')).toEqual({
        name: 'FRIM',
        map: null,
      })
    }
  })
})

describe('the stacked address block', () => {
  it('heads the block with the name and keeps it out of the rows', () => {
    const [line] = addressLines([FYLKINGEN])
    expect(line.name).toBe('Fylkingen')
    expect(line.rows).toEqual([
      'Torkel Knutssonsgatan 2',
      'Stockholm 118 25',
      'SE',
    ])
  })

  it('joins region and country after the town line', () => {
    const [line] = addressLines([
      {
        name: 'Roulette',
        street: '509 Atlantic Ave',
        locality: 'Brooklyn',
        region: 'NY',
        country: 'US',
      },
    ])
    expect(line.rows).toEqual(['509 Atlantic Ave', 'Brooklyn', 'NY, US'])
  })

  it('renders a bare name as a heading with no rows', () => {
    const [line] = addressLines([{ name: 'Jitsi' }])
    expect(line.name).toBe('Jitsi')
    expect(line.rows).toEqual([])
  })

  it('keeps the rows of an entry that has no name to head them', () => {
    const [line] = addressLines([
      { street: 'Rungestrasse 20', locality: 'Berlin' },
    ])
    expect(line.name).toBeUndefined()
    expect(line.rows).toEqual(['Rungestrasse 20', 'Berlin'])
  })

  it('keeps the host’s rows when the geo half folds into it', () => {
    const [line] = addressLines([
      FYLKINGEN,
      { name: 'Fylkingen', latitude: '59.3157', longitude: '18.0598' },
    ])
    expect(line.name).toBe('Fylkingen')
    expect(line.rows).toEqual([
      'Torkel Knutssonsgatan 2',
      'Stockholm 118 25',
      'SE',
    ])
  })

  it('prefers the duplicate that splits the address into rows', () => {
    const crammed = { name: 'Fylkingen, Torkel Knutssonsgatan 2' }
    const split = { name: 'Fylkingen', street: 'Torkel Knutssonsgatan 2' }
    for (const order of [
      [crammed, split],
      [split, crammed],
    ]) {
      const [line] = addressLines(order)
      expect(line.name).toBe('Fylkingen')
      expect(line.rows).toEqual(['Torkel Knutssonsgatan 2'])
    }
  })

  it('prints no blank row or heading for whitespace-only fields', () => {
    const [line] = addressLines([
      { name: ' ', street: 'Rungestrasse 20', locality: ' ' },
    ])
    expect(line.name).toBeUndefined()
    expect(line.rows).toEqual(['Rungestrasse 20'])
  })
})

describe('mapHref', () => {
  const label = 'Fylkingen, Stockholm'
  const withCoords = { label, lat: 59.3157, lng: 18.0598 }
  const textOnly = { label }

  it('opens Google Maps on a desktop', () => {
    expect(mapHref(withCoords, 'web')).toBe(
      'https://www.google.com/maps/search/?api=1&query=59.3157%2C18.0598',
    )
    expect(mapHref(textOnly, 'web')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Fylkingen%2C%20Stockholm',
    )
  })

  it('opens Apple Maps on iOS, labelling the pin when it has one', () => {
    expect(mapHref(withCoords, 'apple')).toBe(
      'https://maps.apple.com/?q=Fylkingen%2C%20Stockholm&ll=59.3157,18.0598',
    )
    expect(mapHref(textOnly, 'apple')).toBe(
      'https://maps.apple.com/?q=Fylkingen%2C%20Stockholm',
    )
  })

  it('opens the Google Maps app, not a geo: scheme, on Android', () => {
    expect(mapHref(withCoords, 'android')).toBe(mapHref(withCoords, 'web'))
    expect(mapHref(textOnly, 'android')).toBe(mapHref(textOnly, 'web'))
  })

  it('writes a tiny coordinate as a plain decimal', () => {
    const tiny = { label, lat: 0.0000001, lng: 18.0598 }
    for (const platform of ['web', 'apple', 'android'] as const) {
      expect(mapHref(tiny, platform), platform).not.toContain('e-')
    }
    expect(mapHref(tiny, 'apple')).toContain('&ll=0,18.0598')
  })

  it('searches the address rather than sending a non-finite pair', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      for (const platform of ['web', 'apple', 'android'] as const) {
        expect(mapHref({ label, lat: bad, lng: 18 }, platform)).toBe(
          mapHref({ label }, platform),
        )
        expect(mapHref({ label, lat: 59.3, lng: bad }, platform)).toBe(
          mapHref({ label }, platform),
        )
      }
    }
  })

  it('searches the address when rounding lands the pair on 0,0', () => {
    const atlantic = { label, lat: 0.0000001, lng: 0.0000002 }
    for (const platform of ['web', 'apple', 'android'] as const) {
      expect(mapHref(atlantic, platform), platform).toBe(
        mapHref({ label }, platform),
      )
    }
  })

  it('writes an ordinary coordinate the way the record did', () => {
    expect(mapHref({ label, lat: 59.3157, lng: 18 }, 'apple')).toContain(
      '&ll=59.3157,18',
    )
    expect(mapHref({ label, lat: -74.006, lng: 0 }, 'apple')).toContain(
      '&ll=-74.006,0',
    )
  })

  it('only ever produces an http(s) URL', () => {
    for (const platform of ['web', 'apple', 'android'] as const) {
      for (const target of [withCoords, textOnly]) {
        expect(new URL(mapHref(target, platform)).protocol, platform).toBe(
          'https:',
        )
      }
    }
  })

  it('encodes an address that looks like URL syntax', () => {
    const hostile = 'A&B (rear) ?q=#frag'
    const apple = new URL(
      mapHref({ label: hostile, lat: 1.5, lng: 2.5 }, 'apple'),
    )
    expect(apple.searchParams.get('q')).toBe(hostile)
    expect(apple.searchParams.get('ll')).toBe('1.5,2.5')
    expect([...apple.searchParams.keys()]).toEqual(['q', 'll'])
    expect(apple.hash).toBe('')
    const web = new URL(mapHref({ label: hostile }, 'web'))
    expect(web.searchParams.get('query')).toBe(hostile)
    expect([...web.searchParams.keys()]).toEqual(['api', 'query'])
    expect(web.hash).toBe('')
  })
})

describe('opensInNewTab', () => {
  it('opens a new tab on a desktop', () => {
    expect(opensInNewTab('web')).toBe(true)
  })

  it('opens no new tab on either phone platform', () => {
    expect(opensInNewTab('apple')).toBe(false)
    expect(opensInNewTab('android')).toBe(false)
  })

  it('opens no new tab before the platform is known', () => {
    expect(opensInNewTab(null)).toBe(false)
  })
})

describe('detectMapPlatform', () => {
  const UAS: ReadonlyArray<[string, string, number, string]> = [
    [
      'iPhone Safari',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
      5,
      'apple',
    ],
    [
      'iPhone Chrome',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/119.0 Mobile/15E148 Safari/604.1',
      5,
      'apple',
    ],
    [
      'iPad Safari (desktop UA)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
      5,
      'apple',
    ],
    [
      'macOS Safari',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
      0,
      'web',
    ],
    [
      'Android Chrome',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36',
      5,
      'android',
    ],
    [
      'Windows Chrome',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
      0,
      'web',
    ],
    [
      'Windows touch laptop',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
      10,
      'web',
    ],
    ['no user agent at all', '', 0, 'web'],
  ]

  it.each(UAS)('%s', (_name, ua, touchPoints, expected) => {
    expect(detectMapPlatform(ua, touchPoints)).toBe(expected)
  })
})

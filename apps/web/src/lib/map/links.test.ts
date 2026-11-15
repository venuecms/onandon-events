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

// VEN-1005: an address was inert text, so getting directions meant copying it
// out by hand. What is worth holding here is the two halves the issue is
// about — which program a device hands off to, and that the thing handed off
// is the right place.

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

  // The geo half of a record is an entry of its own, and it has nothing to
  // show. The event page renders no line for it, and so there is no link.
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

  // The three answers a line can get: a pin, a search for its own text, or
  // no link at all. Containing matchers, not whole shapes: these tests are
  // about which lines there are and where each one opens, and the display
  // split (`name`/`rows`, VEN-1044) has its own describe below.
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

  // A coordinate on its own has no address to show, so it is not a line —
  // it is the coordinate for the line beside it.
  it('renders no line for an unnamed geo entry', () => {
    expect(addressLines([GEO])).toEqual([])
  })

  it('keeps an entry that carries its own coordinate', () => {
    expect(addressLines([{ ...FYLKINGEN, ...GEO }])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })

  // The ordinary record: street in one entry, coordinate in another.
  it('lends an unnamed coordinate to the one line that renders', () => {
    expect(addressLines([FYLKINGEN, GEO])).toEqual([pin(FULL, STOCKHOLM)])
  })

  // Two geocoder spellings of one venue, metres apart — the c-base case.
  // Same place, so it still lends.
  it('treats coordinates within ten metres as one spot', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '59.31571', longitude: '18.05982' },
        { latitude: '59.31573', longitude: '18.05981' },
      ]),
    ).toEqual([pin(FULL, { lat: 59.31571, lng: 18.05982 })])
  })

  // Measured rather than gridded: a fixed grid splits a pair that straddles
  // a cell boundary, and the map's grid boundary falls at 4 decimal places.
  // Two spellings 2 mm apart are not the record contradicting itself.
  it('does not split a pair that straddles the map grid', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '59.31504999', longitude: '18.0598' },
        { latitude: '59.31505001', longitude: '18.0598' },
      ]),
    ).toEqual([pin(FULL, { lat: 59.31504999, lng: 18.0598 })])
  })

  // A bounding box over min/max longitude wraps at ±180, so two spellings
  // either side of the date line give a two-metre box that a third
  // coordinate half a world away sits inside unseen.
  it('sees a coordinate a wrapped bounding box would hide', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '-16.8', longitude: '179.99999' },
        { latitude: '-16.8', longitude: '-179.99999' },
        { latitude: '-16.8', longitude: '0' },
      ]),
    ).toEqual([search(FULL)])
    // And the date-line pair on its own is the ~2 m apart it really is.
    expect(
      addressLines([
        FYLKINGEN,
        { latitude: '-16.8', longitude: '179.99999' },
        { latitude: '-16.8', longitude: '-179.99999' },
      ]),
    ).toEqual([pin(FULL, { lat: -16.8, lng: 179.99999 })])
  })

  // One pool per line and one vote over it, which is what the three steps
  // pool coordinates for rather than resolving as they go. Resolving at each
  // step let the next one chain off a collapsed representative: these three
  // spellings span 18 m, and arriving as host + named-geo repeat + duplicate
  // host line they used to produce a confident pin on the middle one.
  it('does not let the fold collapse a pool the dedup then chains off', () => {
    const south = { latitude: '59.31562', longitude: '18.0598' }
    const middle = { latitude: '59.31570', longitude: '18.0598' }
    const north = { latitude: '59.31578', longitude: '18.0598' }
    // All on one line: refused, which is the answer the other two must match.
    expect(addressLines([FYLKINGEN, south, middle, north])).toEqual([
      search(FULL),
    ])
    // Split across the fold and the dedup.
    expect(
      addressLines([
        { ...FYLKINGEN, ...middle },
        { name: 'Fylkingen', ...south },
        { ...FYLKINGEN, ...north },
      ]),
    ).toEqual([search(FULL)])
  })

  // And the cap bounds the *place*: one pool, so the eleven arrive at one
  // vote however the record splits them across entries. (Unlike the case
  // above, this is a guard rather than a fix — the three-vote version
  // happened to refuse these too, because each vote also saw a disagreement.)
  it('bounds the whole pool, not each step that adds to it', () => {
    const spread = Array.from({ length: 11 }, (_, i) => ({
      name: 'Fylkingen',
      latitude: `${55 + i}`,
      longitude: '18.0598',
    }))
    expect(addressLines([FYLKINGEN, ...spread])).toEqual([search(FULL)])
  })

  // The comparison is pairwise, so the set it runs over is bounded —
  // `locations[]` is not. Above the cap it refuses rather than guessing, and
  // it counts *distinct* coordinates, so a record repeating one of them does
  // not talk itself out of its own pin.
  it('bounds the comparison by distinct coordinate, not by entry', () => {
    const repeated = Array.from({ length: 20 }, () => GEO)
    expect(addressLines([FYLKINGEN, ...repeated])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
    // Nine different spots, all over Sweden, is past the cap.
    const scattered = Array.from({ length: 9 }, (_, i) => ({
      latitude: `${55 + i}`,
      longitude: '18.0598',
    }))
    expect(addressLines([FYLKINGEN, ...scattered])).toEqual([search(FULL)])
  })

  // The cap counts distinct *answers*, at the precision the href is built
  // with — nine entries agreeing to eight decimal places are one coordinate
  // as far as any map is concerned, not nine spellings to disagree over.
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

  // The two halves of a record are written by hand often enough that one
  // spells the venue differently. Failing to fold renders a duplicate line
  // holding the only pin while the full address drops to a text search.
  it('folds a named geo entry whose name differs only in case', () => {
    expect(addressLines([FYLKINGEN, { name: 'fylkingen', ...GEO }])).toEqual([
      pin(FULL, STOCKHOLM),
    ])
  })

  // "Within ten metres" does not chain: three spellings 9 m apart in a line
  // span 18 m, and which one the record wrote first must not decide whether
  // it agrees with itself.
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
    // The missing-coordinate sentinel, and an out-of-range latitude.
    expect(
      addressLines([FYLKINGEN, { latitude: '0', longitude: '0' }]),
    ).toEqual([search(FULL)])
    expect(
      addressLines([FYLKINGEN, { latitude: '95', longitude: '18' }]),
    ).toEqual([search(FULL)])
  })

  // An entry that names no address is not an address. `locations[]` is a union
  // and toLocations() drops the `$type`, so a virtual event's `#uri` entry
  // arrives here as a name and a url — and a map search for a videoconference
  // is a worse answer than the plain text it used to be.
  it('does not link a line that is nothing but a name', () => {
    expect(addressLines([{ name: 'Jitsi' }])).toEqual([text('Jitsi')])
    expect(
      addressLines([{ name: 'Jitsi', uri: 'https://meet.example.org/drone' }]),
    ).toEqual([text('Jitsi')])
  })

  // The identifier members locate a place without describing one, so there is
  // no line to draw: a label built from them would print an opaque id, and a
  // map search for it finds nothing.
  it('draws no line for an entry that is only an identifier', () => {
    expect(
      addressLines([{ fsqPlaceId: '4b05' }, { h3: '8a194ad3056ffff' }]),
    ).toEqual([])
  })

  // `country` is the address variant's one required field, so `{country}` is
  // the minimal valid entry — and a map search for a nation is not directions
  // to anything. Anything beside it gives the search something to find.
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

  // An unsendable coordinate is no coordinate the whole way through. Without
  // that, this line would be classified as a pin and then fall back to a map
  // search for a videoconference — the thing the not-an-address rule above
  // exists to prevent.
  it('treats a coordinate no map can be sent as absent', () => {
    // 11 cm off Null Island, which rounds onto the 0,0 sentinel.
    const atlantic = { latitude: '0.0000001', longitude: '0.0000002' }
    expect(addressLines([{ name: 'Jitsi' }, atlantic])).toEqual([text('Jitsi')])
    expect(addressLines([FYLKINGEN, atlantic])).toEqual([search(FULL)])
  })

  // Whether the text is an address belongs to the place, not to whichever
  // copy of it the record wrote first.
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

  // A coordinate is exact, so `postal` has no say in it: an entry carrying
  // its own coordinate is pinned whatever its text precision, and the one
  // line of a record that carries one other coordinate is the same answer
  // reached two ways. `postal` decides only whether the *text* is worth
  // searching for.
  it('lends a coordinate to the one line there is, whatever it says', () => {
    expect(addressLines([{ name: 'Jitsi' }, GEO])).toEqual([
      pin('Jitsi', STOCKHOLM),
    ])
    // The case the gate used to cost: a venue named with nothing postal but
    // its country, and its coordinate in the entry beside it.
    expect(addressLines([{ name: 'Fylkingen', country: 'SE' }, GEO])).toEqual([
      pin('Fylkingen, SE', STOCKHOLM),
    ])
  })

  // A bare name beside an address blocks the lend, because it is equally
  // what a second venue named without an address looks like — and once
  // toLocations() has dropped the `$type` the two are the same entry. The
  // address keeps its text search rather than risking the other venue's pin.
  it('lends nothing past a second line, whatever that line is', () => {
    expect(addressLines([FYLKINGEN, GEO, { name: 'Jitsi' }])).toEqual([
      search(FULL),
      text('Jitsi'),
    ])
    // The case that reading costs: a second venue the record names but does
    // not address, whose coordinate is the loose one.
    expect(addressLines([FYLKINGEN, { name: 'c-base' }, CBASE_GEO])).toEqual([
      search(FULL),
      text('c-base'),
    ])
  })

  // The failure the projection exists for. An aggregator repo can publish one
  // record naming two venues; handing the single coordinate to both lines
  // would open one venue's pin from the other's address, and silently,
  // because a coordinate replaces the address text in the href entirely.
  it('lends an unnamed coordinate to nobody when two lines render', () => {
    expect(addressLines([FYLKINGEN, CBASE, CBASE_GEO])).toEqual([
      search(FULL),
      search(addressText(CBASE)),
    ])
  })

  it('lends nothing when the record disagrees about where it is', () => {
    expect(addressLines([FYLKINGEN, GEO, CBASE_GEO])).toEqual([search(FULL)])
  })

  // The loose coordinates are a vote, not a fallback: one that disagrees
  // with the coordinate already on the line contests it, the same way a
  // named geo entry or a duplicate line would.
  it('drops a coordinate an unnamed geo entry disagrees with', () => {
    const NYC: EventLocation = { latitude: '40.7128', longitude: '-74.006' }
    // The line's own coordinate.
    expect(addressLines([{ ...FYLKINGEN, ...GEO }, NYC])).toEqual([
      search(FULL),
    ])
    // And one it took from a named geo entry.
    expect(
      addressLines([FYLKINGEN, { name: 'Fylkingen', ...GEO }, NYC]),
    ).toEqual([search(FULL)])
    // Including on a line too imprecise to have been lent one: whether the
    // record contradicts itself is a fact about the record, not about how
    // this line is written.
    expect(addressLines([{ name: 'Fylkingen', ...GEO }, NYC])).toEqual([
      text('Fylkingen'),
    ])
  })

  // A *named* geo entry is the publisher saying which line the coordinate
  // belongs to — and it would otherwise render as a second line that just
  // repeats the venue name.
  it('folds a named geo entry into the address of the same name', () => {
    const named: EventLocation = { name: 'Fylkingen', ...GEO }
    expect(addressLines([FYLKINGEN, named])).toEqual([pin(FULL, STOCKHOLM)])
    // Record order is the publisher's, not ours.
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

  // The fold refuses to guess for the same reason the unnamed path does: a
  // coordinate replaces the address text in the href, so a wrong one is a
  // confident pin on the wrong building with nothing contradicting it.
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

  // The bare lines still fold — they read nothing the address does not — but
  // the coordinate they disagreed on does not survive the fold, so record
  // order cannot decide which city the link opens.
  it('keeps no coordinate when the repeats of a name disagree', () => {
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
      ]),
    ).toEqual([search(FULL)])
  })

  // The host's own coordinate is in the same vote, not above it: the two
  // halves of one record disagreeing is the record being wrong about where it
  // is, which is not a reason to trust the address half.
  it('keeps no coordinate when the address and its geo half disagree', () => {
    expect(
      addressLines([
        { ...FYLKINGEN, ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
      ]),
    ).toEqual([search(FULL)])
  })

  // A repeated address entry is still one place, so it must not defeat the
  // fold — otherwise the full address would search its text while a line
  // reading nothing but the venue name carried the real pin.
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

  // A record that contradicted itself said something stronger than nothing,
  // so the unnamed lend must not answer it with a third coordinate. Without
  // this the line would open New York.
  it('lends nothing to a line whose own coordinates were contested', () => {
    const NYC: EventLocation = { latitude: '40.7128', longitude: '-74.006' }
    expect(
      addressLines([
        { ...FYLKINGEN, ...GEO },
        { ...FYLKINGEN, ...CBASE_GEO },
        NYC,
      ]),
    ).toEqual([search(FULL)])
    // Same through the named-geo path, where the fold is what contested it.
    expect(
      addressLines([
        FYLKINGEN,
        { name: 'Fylkingen', ...GEO },
        { name: 'Fylkingen', ...CBASE_GEO },
        NYC,
      ]),
    ).toEqual([search(FULL)])
  })

  // The contest is recorded against the label, not the entry that raised it.
  // Here the fold's host is the *second* entry of its label, so the line the
  // dedup keeps is a different object — and its own coordinate would have
  // become a confident New York pin.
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

  // A copy of a contested line carrying a coordinate must not put one back
  // either.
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

  // Two entries that read identically are one place as far as the viewer can
  // tell, and the route keys the list by label.
  it('deduplicates lines that read the same', () => {
    expect(addressLines([FYLKINGEN, { ...FYLKINGEN }])).toEqual([search(FULL)])
  })

  // The dedup runs before the lend, so a record that repeats its address
  // still renders one line — and that line should still get the one
  // coordinate the record carries, not degrade to a text search.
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

// VEN-1055: the event page's heading line used to name the *publisher's*
// venue beside the date and the time — "FRIM" on an event in
// Timmermansgården — while the room the viewer is walking into appeared only
// in the address block further down. The heading now names the place the
// record locates, and opens the same map the block's [ map ] link does.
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

  // A place the record names but cannot send anyone to — a virtual event's
  // `#uri` entry arrives as a bare name, and a map search for "Jitsi" is a
  // worse answer than no link. The name still heads the line.
  it('names a place with no map, rather than linking nowhere', () => {
    expect(headingPlace(addressLines([{ name: 'Jitsi' }]), null)).toEqual({
      name: 'Jitsi',
      map: null,
    })
  })

  // An unnamed entry has rows but no heading, and the joined label is a
  // whole address — far too long for a line that sits beside the date.
  it('skips a line the record left unnamed', () => {
    const lines = addressLines([
      { street: 'Rungestrasse 20', locality: 'Berlin' },
      { name: 'c-base', street: 'Rungestrasse 20' },
    ])
    expect(headingPlace(lines, null)?.name).toBe('c-base')
  })

  // Deliberately NOT collapsed against the publisher the credit row names,
  // which is what this line used to do (the VEN-1027 sameVenue check). A
  // venue hosting its own events now reads "Fylkingen" here and "Event
  // listed by Fylkingen" below — one name twice, and that is the point: the
  // two lines answer different questions and open different pages, and
  // collapsing would withhold the heading's map link from every venue whose
  // account shares its name.
  it('names the place even when the publisher shares its name', () => {
    expect(headingPlace(addressLines([FYLKINGEN]), null)).toEqual({
      name: 'Fylkingen',
      map: { label: addressText(FYLKINGEN) },
    })
  })

  // An aggregator repo can publish a record naming two venues. Record order
  // decides, the same way the address block and the map targets order them.
  it('keeps the first place a record names', () => {
    const lines = addressLines([FYLKINGEN, { name: 'c-base' }])
    expect(headingPlace(lines, null)?.name).toBe('Fylkingen')
  })

  // The fallback: the sidecar's venue name, which is what the line used to
  // show unconditionally. Unlinked, and only where the record shows no
  // address at all — the name came off the publisher, not off this record's
  // `locations[]`.
  it('falls back to the publisher’s venue, with no map', () => {
    expect(headingPlace(addressLines([]), 'FRIM')).toEqual({
      name: 'FRIM',
      map: null,
    })
  })

  // The gate on the fallback, and the whole point of the issue. A record
  // that locates its event by address alone has a place — it just has no
  // name for it — so there is nothing here for the publisher's venue to
  // stand in for. Printing "FRIM" beside the time while the block below
  // printed "Rungestrasse 20, Berlin" is the organiser-as-location reading
  // VEN-1055 removes, stated by the page against itself.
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

  // The fallback is the *publisher's* venue — the site that listed the
  // event, a promoter as often as a building — so a coordinate this record
  // carries is not its coordinate. addressLines lends a loose pair to a sole
  // address line; there is no line here to lend it to, and pinning the
  // organiser to it would put them back on the heading as a location.
  it('never links the fallback, not even to a record’s loose coordinate', () => {
    const lines = addressLines([{ latitude: '59.3157', longitude: '18.0598' }])
    expect(lines).toEqual([])
    expect(headingPlace(lines, 'FRIM')).toEqual({ name: 'FRIM', map: null })
  })

  // Record order, not map-first: the block below leads with the place the
  // record names first, and naming the second one up here — because it
  // happens to be the mappable one — would put the two out of step.
  it('keeps the first named place even when a later one has the map', () => {
    const lines = addressLines([{ name: 'Jitsi' }, FYLKINGEN])
    expect(headingPlace(lines, null)).toEqual({ name: 'Jitsi', map: null })
  })

  // The caller hands over the sidecar's value verbatim, which is optional on
  // the event and may be whitespace — the same reason addressLines trims the
  // names it returns rather than printing an empty bold line.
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

  // The gate above counts lines, so an entry that produces a line while
  // locating nothing would take the heading's place away and put nothing in
  // it. A whitespace-only field is that entry: addressText joins its fields
  // verbatim and hands back a truthy string, while addressRows trims and
  // hands back nothing. It is not a line, so the publisher still answers
  // "where" — and the page is spared an empty address block whose `[ map ]`
  // link searches a space.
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

// The display split (VEN-1044): the frame stacks each place as a bold name
// over plain address rows — street, then the town with its code beside it —
// with the map link under them. `label` stays the single joined line the
// map is sent; these fields are what the page prints instead of it.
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

  // The fold drops the geo half's bare repeat of the name; the line that
  // survives is the host, so the block prints the host's address.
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

  // One label, written two ways: everything crammed into `name`, and the
  // same text split across the fields. Only the split copy has rows for the
  // block, so the dedup prefers it — and takes its heading with it, never
  // grafting one copy's rows under the other's name.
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

  // A whitespace-only field costs the joined label nothing but a stray
  // comma; printed as a row of its own it would be a visibly blank line,
  // and as a heading an empty bold paragraph.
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

  // Desktop has no map program to hand off to, so the issue asks for Google
  // Maps — a place view with Directions one click away.
  it('opens Google Maps on a desktop', () => {
    expect(mapHref(withCoords, 'web')).toBe(
      'https://www.google.com/maps/search/?api=1&query=59.3157%2C18.0598',
    )
    expect(mapHref(textOnly, 'web')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Fylkingen%2C%20Stockholm',
    )
  })

  // A universal link, so iOS opens the Maps app with no URL scheme that
  // could be unregistered. With `ll` fixing the point, `q` is the pin's
  // label rather than a search term.
  it('opens Apple Maps on iOS, labelling the pin when it has one', () => {
    expect(mapHref(withCoords, 'apple')).toBe(
      'https://maps.apple.com/?q=Fylkingen%2C%20Stockholm&ll=59.3157,18.0598',
    )
    expect(mapHref(textOnly, 'apple')).toBe(
      'https://maps.apple.com/?q=Fylkingen%2C%20Stockholm',
    )
  })

  // Android gets the same https URL, which Google Maps claims as a verified
  // app link — so it opens the app, and degrades to a working page rather
  // than to the ERR_UNKNOWN_URL_SCHEME a `geo:` URI raises inside an in-app
  // browser. Nothing on this platform may be a non-http scheme.
  it('opens the Google Maps app, not a geo: scheme, on Android', () => {
    expect(mapHref(withCoords, 'android')).toBe(mapHref(withCoords, 'web'))
    expect(mapHref(textOnly, 'android')).toBe(mapHref(textOnly, 'web'))
  })

  // Number#toString goes exponential below 1e-6, and `1e-7` is not a
  // coordinate either provider parses — with nothing to fall back on, since
  // the coordinate has replaced the address text in the href.
  it('writes a tiny coordinate as a plain decimal', () => {
    const tiny = { label, lat: 0.0000001, lng: 18.0598 }
    for (const platform of ['web', 'apple', 'android'] as const) {
      expect(mapHref(tiny, platform), platform).not.toContain('e-')
    }
    expect(mapHref(tiny, 'apple')).toContain('&ll=0,18.0598')
  })

  // Rounding to 6 places can rebuild exactly the 0,0 sentinel the store
  // rejects, so the pair is re-gated afterwards. Otherwise a record 11 cm
  // off Null Island would drop its address text for a confident pin in the
  // Atlantic.
  // usableCoords answers `true` for NaN — every comparison against it is
  // false, the bounds included — so finiteness is checked separately.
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

  // Records are untrusted text. Every branch builds its URL from encoded
  // parts, so an address can be data but never syntax.
  it('encodes an address that looks like URL syntax', () => {
    const hostile = 'A&B (rear) ?q=#frag'
    // Apple reads `q` as the pin's label, so the record's text really is a
    // parameter value there: it has to survive the round trip intact and add
    // no parameter of its own.
    const apple = new URL(
      mapHref({ label: hostile, lat: 1.5, lng: 2.5 }, 'apple'),
    )
    expect(apple.searchParams.get('q')).toBe(hostile)
    expect(apple.searchParams.get('ll')).toBe('1.5,2.5')
    expect([...apple.searchParams.keys()]).toEqual(['q', 'll'])
    expect(apple.hash).toBe('')
    // Google's single `query` is the address when there is no coordinate.
    const web = new URL(mapHref({ label: hostile }, 'web'))
    expect(web.searchParams.get('query')).toBe(hostile)
    expect([...web.searchParams.keys()]).toEqual(['api', 'query'])
    expect(web.hash).toBe('')
  })
})

// The phone-vs-desktop half of the destination decision. A pure function so
// it can be asserted directly: asserting it only through the server render
// pinned nothing but "not truthy for null", which an inverted rule also
// satisfies.
describe('opensInNewTab', () => {
  // A desktop destination really is a web page, and the event page should
  // survive it.
  it('opens a new tab on a desktop', () => {
    expect(opensInNewTab('web')).toBe(true)
  })

  // Both phone platforms hand the navigation to an app, so a tab opened for
  // one is a tab the viewer comes back to empty.
  it('opens no new tab on either phone platform', () => {
    expect(opensInNewTab('apple')).toBe(false)
    expect(opensInNewTab('android')).toBe(false)
  })

  // The pre-hydration answer is every device at once, so it must not be
  // mistaken for the desktop it looks like.
  it('opens no new tab before the platform is known', () => {
    expect(opensInNewTab(null)).toBe(false)
  })
})

describe('detectMapPlatform', () => {
  // Real UAs. The device half of the issue lives entirely in this table.
  const UAS: ReadonlyArray<[string, string, number, string]> = [
    [
      'iPhone Safari',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
      5,
      'apple',
    ],
    [
      // Chrome on iOS is WebKit with its own token; it is still an iPhone.
      'iPhone Chrome',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/119.0 Mobile/15E148 Safari/604.1',
      5,
      'apple',
    ],
    [
      // iPadOS 13+ ships a desktop UA saying `Macintosh` and nothing else.
      'iPad Safari (desktop UA)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
      5,
      'apple',
    ],
    [
      // The same string from a Mac, which is a desktop.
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
      // A Windows laptop with a touch screen is still a desktop.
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

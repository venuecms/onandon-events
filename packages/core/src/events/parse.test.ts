import { describe, expect, it } from 'vitest'
import {
  EXTRAS_COLLECTION,
  eventTimeMs,
  extrasTarget,
  hasExtras,
  hasTimeOfDay,
  hasZoneDesignator,
  ingestCutoffMs,
  mergeExtras,
  parseAtUri,
  startInstantMs,
  toArtists,
  toExtras,
  toDescriptionFacets,
  toEvent,
  toImage,
  toLocations,
  withinIngestHorizon,
} from './parse.ts'
import type { VenueEvent } from './types.ts'

const NOW = Date.parse('2026-10-03T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000

function stubEvent(times: {
  createdAt?: string
  startsAt?: string
  endsAt?: string
}): VenueEvent {
  return {
    uri: 'at://did:plc:x/community.lexicon.calendar.event/rk',
    did: 'did:plc:x',
    rkey: 'rk',
    name: 'Show',
    createdAt: times.createdAt ?? '2020-01-01T00:00:00Z',
    startsAt: times.startsAt,
    endsAt: times.endsAt,
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

describe('ingestCutoffMs', () => {
  it('defaults to a 30-day (~1 month) horizon', () => {
    expect(ingestCutoffMs(NOW, undefined)).toBe(NOW - 30 * DAY)
  })

  it('honors the env override in days and falls back on junk or non-positive values', () => {
    expect(ingestCutoffMs(NOW, '14')).toBe(NOW - 14 * DAY)
    expect(ingestCutoffMs(NOW, '')).toBe(NOW - 30 * DAY)
    expect(ingestCutoffMs(NOW, '-7')).toBe(NOW - 30 * DAY)
    // 0 would make the cutoff "now" and reject every event that has already
    // started — a misconfiguration, not a meaningful horizon.
    expect(ingestCutoffMs(NOW, '0')).toBe(NOW - 30 * DAY)
  })

  it('clamps oversized overrides instead of shrinking the horizon', () => {
    // A day count pasted in milliseconds would push the cutoff outside JS
    // Date's range, where the SQL legs' toISOString cast throws — the trim
    // and every pg read would fail on each sweep until someone fixed the
    // env. Clamped to a century, NOT defaulted: an oversized value means
    // "keep more", and now that the trim physically deletes, falling back
    // to 30 days would erase exactly what the operator asked to keep.
    expect(ingestCutoffMs(NOW, '2592000000')).toBe(NOW - 36_500 * DAY)
    // A deliberate keep-everything setting inside Date range clamps too.
    expect(ingestCutoffMs(NOW, '40000')).toBe(NOW - 36_500 * DAY)
  })
})

describe('eventTimeMs', () => {
  it('uses the later of endsAt and startsAt, so a broken endsAt cannot hide an upcoming show', () => {
    const ends = stubEvent({
      startsAt: '2026-09-01T00:00:00Z',
      endsAt: '2026-09-02T00:00:00Z',
    })
    expect(eventTimeMs(ends)).toBe(Date.parse('2026-09-02T00:00:00Z'))
    const brokenEnds = stubEvent({
      startsAt: '2026-11-20T00:00:00Z',
      endsAt: '2025-06-01T00:00:00Z',
    })
    expect(eventTimeMs(brokenEnds)).toBe(Date.parse('2026-11-20T00:00:00Z'))
  })

  it('falls back to createdAt only when the event carries no usable dates', () => {
    const created = stubEvent({ createdAt: '2026-01-01T00:00:00Z' })
    expect(eventTimeMs(created)).toBe(Date.parse('2026-01-01T00:00:00Z'))
    // An archive import re-publishing old events gets a fresh createdAt;
    // the event's own dates must win so the horizon still applies.
    const archived = stubEvent({
      createdAt: '2026-10-01T00:00:00Z',
      startsAt: '2019-06-01T00:00:00Z',
      endsAt: '2019-06-02T00:00:00Z',
    })
    expect(eventTimeMs(archived)).toBe(Date.parse('2019-06-02T00:00:00Z'))
  })

  it('returns null when nothing parses', () => {
    expect(eventTimeMs(stubEvent({ createdAt: 'garbage' }))).toBeNull()
  })
})

describe('withinIngestHorizon', () => {
  const cutoff = ingestCutoffMs(NOW, undefined)

  it('admits recent, running, and future events; rejects old ones', () => {
    expect(
      withinIngestHorizon(
        stubEvent({ startsAt: '2026-09-10T00:00:00Z' }),
        cutoff,
      ),
    ).toBe(true)
    // Long-running: started 4 months ago, still on.
    expect(
      withinIngestHorizon(
        stubEvent({
          startsAt: '2026-06-01T00:00:00Z',
          endsAt: '2026-12-01T00:00:00Z',
        }),
        cutoff,
      ),
    ).toBe(true)
    expect(
      withinIngestHorizon(
        stubEvent({ startsAt: '2025-06-01T00:00:00Z' }),
        cutoff,
      ),
    ).toBe(false)
  })

  it('rejects events with no parseable timestamp at all', () => {
    expect(withinIngestHorizon(stubEvent({ createdAt: 'soon' }), cutoff)).toBe(
      false,
    )
  })
})

describe('parseAtUri', () => {
  it('splits a three-segment at:// reference', () => {
    expect(parseAtUri('at://did:plc:abc/com.example.coll/rk1')).toEqual({
      did: 'did:plc:abc',
      collection: 'com.example.coll',
      rkey: 'rk1',
    })
  })

  it('rejects non-at uris and malformed segment counts', () => {
    expect(parseAtUri('https://example.com/a/b')).toBeNull()
    expect(parseAtUri('at://did:plc:abc/coll')).toBeNull()
    expect(parseAtUri('at://did:plc:abc/coll/rk/extra')).toBeNull()
    expect(parseAtUri('at://did:plc:abc//rk')).toBeNull()
  })
})

describe('startInstantMs', () => {
  it('parses an ISO start and sinks missing or junk values', () => {
    expect(startInstantMs('2026-10-05T18:00:00Z')).toBe(
      Date.parse('2026-10-05T18:00:00Z'),
    )
    expect(startInstantMs(undefined)).toBe(Number.POSITIVE_INFINITY)
    expect(startInstantMs('')).toBe(Number.POSITIVE_INFINITY)
    expect(startInstantMs('not a date')).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('hasTimeOfDay and hasZoneDesignator', () => {
  // What a record date says about itself, read off the string: the feed's
  // date line needs the two halves apart (a day is not a zoneless instant),
  // and composeFeed's grace allowance needs them together.
  it('tells a day from a moment in one', () => {
    expect(hasTimeOfDay('2026-10-05')).toBe(false)
    expect(hasTimeOfDay('2026-10-05T18:00:00Z')).toBe(true)
    expect(hasTimeOfDay(undefined)).toBe(false)
  })

  it('accepts the space separator RFC 3339 allows by agreement', () => {
    // Publishers write it, and nothing validates a record on the way in.
    expect(hasTimeOfDay('2026-10-05 18:00:00')).toBe(true)
    expect(hasTimeOfDay('2026-10-05 18:00:00Z')).toBe(true)
    expect(hasZoneDesignator('2026-10-05 18:00:00Z')).toBe(true)
  })

  it('accepts either case of the separator and the Zulu marker', () => {
    // RFC 3339 §5.6 allows both, and Date.parse reads them identically — so
    // a lowercase record must not be read as a date with no time, which
    // would earn it a day-and-a-half of grace it has not.
    expect(hasTimeOfDay('2026-10-05t18:00:00z')).toBe(true)
    expect(hasZoneDesignator('2026-10-05t18:00:00z')).toBe(true)
    expect(hasZoneDesignator('2026-10-05T18:00:00Z')).toBe(true)
  })

  it('reads an offset as a zone and its absence as none', () => {
    expect(hasZoneDesignator('2026-10-05T18:00:00+02:00')).toBe(true)
    expect(hasZoneDesignator('2026-10-05T18:00:00+0200')).toBe(true)
    expect(hasZoneDesignator('2026-10-05T18:00:00')).toBe(false)
    expect(hasZoneDesignator('2026-10-05')).toBe(false)
    expect(hasZoneDesignator(undefined)).toBe(false)
  })
})

describe('toLocations', () => {
  it('parses community.lexicon.location.address entries', () => {
    const locations = toLocations([
      {
        $type: 'community.lexicon.location.address',
        country: 'SE',
        street: 'Bergsunds Strand 43',
        locality: 'Stockholm',
        region: 'Stockholm',
        postalCode: '117 38',
        name: 'Fylkingen',
      },
    ])
    expect(locations).toEqual([
      {
        name: 'Fylkingen',
        street: 'Bergsunds Strand 43',
        locality: 'Stockholm',
        region: 'Stockholm',
        country: 'SE',
        postalCode: '117 38',
      },
    ])
  })

  it('parses community.lexicon.location.geo entries', () => {
    const locations = toLocations([
      {
        $type: 'community.lexicon.location.geo',
        latitude: '59.315',
        longitude: '18.032',
        altitude: '12',
        name: 'Fylkingen',
      },
    ])
    expect(locations).toEqual([
      {
        name: 'Fylkingen',
        latitude: '59.315',
        longitude: '18.032',
        altitude: '12',
      },
    ])
  })

  it('parses community.lexicon.location.fsq entries', () => {
    const locations = toLocations([
      {
        $type: 'community.lexicon.location.fsq',
        fsq_place_id: '4b0588b6f964a52096f022e3',
        latitude: '59.315',
        longitude: '18.032',
        name: 'Fylkingen',
      },
    ])
    expect(locations).toEqual([
      {
        name: 'Fylkingen',
        latitude: '59.315',
        longitude: '18.032',
        fsqPlaceId: '4b0588b6f964a52096f022e3',
      },
    ])
  })

  it('parses community.lexicon.location.hthree entries', () => {
    const locations = toLocations([
      {
        $type: 'community.lexicon.location.hthree',
        value: '8a194ad3056ffff',
        name: 'Fylkingen',
      },
    ])
    expect(locations).toEqual([{ name: 'Fylkingen', h3: '8a194ad3056ffff' }])
  })

  it('reads an h3 cell only from a tagged entry', () => {
    expect(toLocations([{ value: '8a194ad3056ffff' }])).toEqual([])
    expect(
      toLocations([
        {
          $type: 'events.smokesignal.calendar.event#location',
          value: 'whatever',
          name: 'Somewhere',
        },
      ]),
    ).toEqual([{ name: 'Somewhere' }])
  })

  it('keeps the url of a community.lexicon.calendar.event#uri entry', () => {
    const locations = toLocations([
      {
        $type: 'community.lexicon.calendar.event#uri',
        uri: 'https://meet.example.org/drone',
        name: 'Jitsi',
      },
    ])
    expect(locations).toEqual([
      { name: 'Jitsi', uri: 'https://meet.example.org/drone' },
    ])
  })

  it('keeps legacy name-only entries and skips empty ones', () => {
    expect(toLocations([{ name: 'Somewhere' }, {}, 'nope', null])).toEqual([
      { name: 'Somewhere' },
    ])
  })
})

describe('toArtists', () => {
  it('sanitizes names and sorts by order', () => {
    const artists = toArtists([
      { name: '  Beta  ', order: 1, url: 'https://beta.example' },
      { name: 'Alpha', order: 0, image: 'https://img.example/a.jpg' },
      { name: '', order: 2 },
      { name: 42 },
      null,
    ])
    expect(artists).toEqual([
      { name: 'Alpha', order: 0, image: 'https://img.example/a.jpg' },
      { name: 'Beta', order: 1, url: 'https://beta.example' },
    ])
  })

  it('defaults order to array index', () => {
    const artists = toArtists([{ name: 'First' }, { name: 'Second' }])
    expect(artists.map((a) => a.order)).toEqual([0, 1])
  })

  it('returns empty for non-arrays', () => {
    expect(toArtists(undefined)).toEqual([])
    expect(toArtists('x')).toEqual([])
  })
})

describe('toExtras', () => {
  const DID = 'did:plc:venue'
  const own = { did: DID, rkey: 'rk1' }
  const read = (record: Record<string, unknown>, target = own) =>
    toExtras(record, DID, target)

  it('reads the venue name the sidecar names alongside the artists', () => {
    expect(
      read({
        artists: [{ name: 'Kali Malone' }],
        venue: { name: '  FRIM  ' },
      }),
    ).toEqual({
      artists: [{ name: 'Kali Malone', order: 0 }],
      venueName: 'FRIM',
    })
  })

  it('leaves the venue name absent rather than empty when unpublished', () => {
    // Absent and blank must read the same: every record published before
    // VEN-1027 carries no `venue`, and an empty string would make the display
    // rule and the "is this sidecar worth a row" rule disagree.
    for (const record of [
      {},
      { venue: null },
      { venue: 'FRIM' },
      { venue: {} },
      { venue: { name: '   ' } },
      { venue: { name: 42 } },
      { venue: { name: '\u0000\u0000' } },
    ]) {
      expect(read(record).venueName).toBeUndefined()
    }
  })

  it('caps a runaway venue name at a label length', () => {
    expect(read({ venue: { name: 'x'.repeat(500) } }).venueName).toHaveLength(
      120,
    )
  })

  it("ignores a venue name claimed over another repo's event", () => {
    // extrasTarget lets a sidecar name an event in another repo, and the row
    // is written whole — so an honoured cross-repo `venue` would let any
    // account rename (and erase) the venue of any event. Its artists still
    // land: that is the trade VEN-838 already made, and a credit is not an
    // attribution.
    const stranger = { did: 'did:plc:someone-else', rkey: 'rk1' }
    expect(
      read(
        { artists: [{ name: 'Kali Malone' }], venue: { name: 'Not Theirs' } },
        stranger,
      ),
    ).toEqual({ artists: [{ name: 'Kali Malone', order: 0 }] })
  })
})

describe('hasExtras', () => {
  it('counts a venue name on its own as worth keeping', () => {
    // The write path reads false as "delete the row", so judging this on the
    // artists alone would drop the venue name of every event with no lineup.
    expect(hasExtras({ artists: [], venueName: 'FRIM' })).toBe(true)
    expect(hasExtras({ artists: [{ name: 'A', order: 0 }] })).toBe(true)
    expect(hasExtras({ artists: [] })).toBe(false)
  })
})

describe('mergeExtras', () => {
  const event: VenueEvent = {
    uri: 'at://did:plc:a/community.lexicon.calendar.event/rk',
    did: 'did:plc:a',
    rkey: 'rk',
    name: 'Show',
    createdAt: '2026-01-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
  }

  it('overlays the venue name without touching the stored payload', () => {
    const merged = mergeExtras(event, { artists: [], venueName: 'FRIM' })
    expect(merged.venueName).toBe('FRIM')
    expect(event.venueName).toBeUndefined()
  })

  it("keeps the record's own artists when the sidecar credits none", () => {
    const withArtists = { ...event, artists: [{ name: 'Local', order: 0 }] }
    const merged = mergeExtras(withArtists, { artists: [], venueName: 'FRIM' })
    expect(merged.artists).toEqual([{ name: 'Local', order: 0 }])
    expect(merged.venueName).toBe('FRIM')
  })

  it('is the identity for an absent sidecar', () => {
    expect(mergeExtras(event, null)).toBe(event)
  })
})

describe('extrasTarget', () => {
  it("resolves the record's event strong ref to its (did, rkey)", () => {
    expect(
      extrasTarget('did:plc:abc', 'rkey1', {
        $type: EXTRAS_COLLECTION,
        event: 'at://did:plc:other/community.lexicon.calendar.event/other',
      }),
    ).toEqual({ did: 'did:plc:other', rkey: 'other' })
  })

  it('falls back to the sidecar’s own (did, rkey) without a ref', () => {
    expect(extrasTarget('did:plc:abc', 'rkey1', {})).toEqual({
      did: 'did:plc:abc',
      rkey: 'rkey1',
    })
  })

  it('treats a non-at:// event value as no ref at all', () => {
    expect(
      extrasTarget('did:plc:abc', 'rkey1', { event: 'https://example.com' }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'rkey1' })
  })

  it('resolves a malformed at:// ref to no target, not the same-rkey fallback', () => {
    // The publisher named a target it failed to express; rebinding to the
    // sidecar's own rkey could attach artists to an unrelated event.
    expect(
      extrasTarget('did:plc:abc', 'rkey1', { event: 'at://did:plc:x/short' }),
    ).toBeNull()
  })
})

describe('toImage', () => {
  const blobRef = {
    $type: 'blob',
    ref: { $link: 'bafkreihdwdcefgh4dqkjv67uzcmw7oje' },
    mimeType: 'image/jpeg',
    size: 12345,
  }

  it('parses an app.bsky.embed.images#image media entry', () => {
    const image = toImage([
      {
        $type: 'app.bsky.embed.images#image',
        image: blobRef,
        alt: 'Poster art',
        aspectRatio: { width: 1600, height: 900 },
      },
    ])
    expect(image).toEqual({
      cid: 'bafkreihdwdcefgh4dqkjv67uzcmw7oje',
      alt: 'Poster art',
      mimeType: 'image/jpeg',
      width: 1600,
      height: 900,
    })
  })

  it('takes the first entry with a usable blob ref', () => {
    const image = toImage([
      'nope',
      null,
      { $type: 'app.bsky.embed.images#image', alt: 'no blob' },
      { image: blobRef },
    ])
    expect(image?.cid).toBe('bafkreihdwdcefgh4dqkjv67uzcmw7oje')
    expect(image?.alt).toBeUndefined()
  })

  it('accepts a bare string ref but not strongRef shapes', () => {
    expect(toImage([{ image: { ref: 'bafystring' } }])).toEqual({
      cid: 'bafystring',
    })
    // strongRef ({ uri, cid }) is a record pointer, not a blob.
    expect(
      toImage([{ image: { uri: 'at://did:plc:x/app.foo/1', cid: 'bafyrec' } }]),
    ).toBeUndefined()
  })

  it('skips entries whose blob declares a non-image mime type', () => {
    expect(
      toImage([
        {
          image: {
            $type: 'blob',
            ref: { $link: 'bafyvideo' },
            mimeType: 'video/mp4',
            size: 1,
          },
        },
        { image: blobRef },
      ])?.cid,
    ).toBe('bafkreihdwdcefgh4dqkjv67uzcmw7oje')
  })

  it('ignores malformed aspect ratios and blank alt', () => {
    const image = toImage([
      {
        image: blobRef,
        alt: '   ',
        aspectRatio: { width: Infinity, height: 'tall' },
      },
    ])
    expect(image).toEqual({
      cid: 'bafkreihdwdcefgh4dqkjv67uzcmw7oje',
      mimeType: 'image/jpeg',
    })
  })

  it('parses the content/aspect_ratio media shape seen on the firehose', () => {
    // Verbatim shape from a live jetstream commit (2026-10-03).
    const image = toImage([
      {
        aspect_ratio: { height: 620, width: 1000 },
        content: {
          $type: 'blob',
          ref: { $link: 'bafkreiafsol4dwdgcjejspizhmpcl3tl4ntjn57xrgsd6r4lls' },
          mimeType: 'image/jpeg',
          size: 155805,
        },
        role: 'thumbnail',
      },
    ])
    expect(image).toEqual({
      cid: 'bafkreiafsol4dwdgcjejspizhmpcl3tl4ntjn57xrgsd6r4lls',
      mimeType: 'image/jpeg',
      width: 1000,
      height: 620,
    })
  })

  it('returns undefined for non-arrays and entries without blobs', () => {
    expect(toImage(undefined)).toBeUndefined()
    expect(toImage('x')).toBeUndefined()
    expect(toImage([])).toBeUndefined()
    expect(toImage([{ image: {} }])).toBeUndefined()
  })
})

describe('toDescriptionFacets', () => {
  const DESC = 'Biljetter via Tickster.'
  // Built, not written: a literal NUL in the source would make this file
  // unsearchable to grep.
  const NUL = String.fromCharCode(0)
  const link = (uri: string) => ({
    $type: 'app.bsky.richtext.facet#link',
    uri,
  })

  it('maps a link facet to its byte range and url', () => {
    expect(
      toDescriptionFacets(
        [
          {
            index: { byteStart: 14, byteEnd: 22 },
            features: [link('https://t.co/x')],
          },
        ],
        DESC,
      ),
    ).toEqual([{ byteStart: 14, byteEnd: 22, uri: 'https://t.co/x' }])
  })

  it('keeps publisher order, including ranges published out of order', () => {
    // One real record facets "Lördag" before "Fredag"; the renderer sorts.
    expect(
      toDescriptionFacets(
        [
          {
            index: { byteStart: 20, byteEnd: 26 },
            features: [link('https://b')],
          },
          {
            index: { byteStart: 0, byteEnd: 6 },
            features: [link('https://a')],
          },
        ],
        'Fredag och Lördag',
      ).map((f) => f.uri),
    ).toEqual(['https://b', 'https://a'])
  })

  it('ignores features that are not links', () => {
    expect(
      toDescriptionFacets(
        [
          {
            index: { byteStart: 0, byteEnd: 4 },
            features: [
              { $type: 'app.bsky.richtext.facet#tag', tag: 'jazz' },
              { $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:x' },
            ],
          },
        ],
        DESC,
      ),
    ).toEqual([])
  })

  it('takes the first link when one range carries two', () => {
    expect(
      toDescriptionFacets(
        [
          {
            index: { byteStart: 0, byteEnd: 4 },
            features: [link('https://a'), link('https://b')],
          },
        ],
        DESC,
      ),
    ).toEqual([{ byteStart: 0, byteEnd: 4, uri: 'https://a' }])
  })

  it.each([
    ['not an array', 'facets'],
    ['an entry with no index', [{ features: [link('https://a')] }]],
    ['an entry with no features', [{ index: { byteStart: 0, byteEnd: 4 } }]],
    [
      'a range with no length',
      [{ index: { byteStart: 4, byteEnd: 4 }, features: [link('https://a')] }],
    ],
    [
      'a reversed range',
      [{ index: { byteStart: 9, byteEnd: 4 }, features: [link('https://a')] }],
    ],
    [
      'a negative offset',
      [{ index: { byteStart: -1, byteEnd: 4 }, features: [link('https://a')] }],
    ],
    [
      'a fractional offset',
      [
        {
          index: { byteStart: 0, byteEnd: 4.5 },
          features: [link('https://a')],
        },
      ],
    ],
    [
      'offsets published as strings',
      [
        {
          index: { byteStart: '0', byteEnd: '4' },
          features: [link('https://a')],
        },
      ],
    ],
    [
      'a link with no uri',
      [
        {
          index: { byteStart: 0, byteEnd: 4 },
          features: [{ $type: 'app.bsky.richtext.facet#link' }],
        },
      ],
    ],
  ])('drops %s', (_name, value) => {
    expect(toDescriptionFacets(value, DESC)).toEqual([])
  })

  it('drops every facet when the description carries a NUL', () => {
    // The write path strips NULs out of the payload, which moves every byte
    // after one — the stored offsets would then name a string that is not
    // the one rendered, and label the wrong words.
    expect(
      toDescriptionFacets(
        [
          {
            index: { byteStart: 15, byteEnd: 23 },
            features: [link('https://t')],
          },
        ],
        `Biljetter ${NUL}via Tickster.`,
      ),
    ).toEqual([])
  })

  it('caps how many facets one record can store', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      index: { byteStart: i * 2, byteEnd: i * 2 + 1 },
      features: [link('https://a')],
    }))
    expect(toDescriptionFacets(many, DESC)).toHaveLength(256)
  })
})

describe('toEvent link facets', () => {
  const facetsOf = (fields: Record<string, unknown>) =>
    toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      {
        name: 'Concert',
        createdAt: '2026-08-01T00:00:00.000Z',
        description: 'Tickets via Tickster and the venue.',
        ...fields,
      },
    )?.descriptionFacets
  const linkFacet = (uri: string, byteStart = 0, byteEnd = 7) => ({
    index: { byteStart, byteEnd },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri }],
  })

  it('reads link facets from `facets`', () => {
    expect(facetsOf({ facets: [linkFacet('https://a.example')] })).toEqual([
      { byteStart: 0, byteEnd: 7, uri: 'https://a.example' },
    ])
  })

  it('combines both fields', () => {
    expect(
      facetsOf({
        descriptionFacets: [linkFacet('https://a.example')],
        facets: [linkFacet('https://b.example', 12, 20)],
      })?.map((facet) => facet.uri),
    ).toEqual(['https://a.example', 'https://b.example'])
  })

  it('keeps `descriptionFacets` when both link the same range', () => {
    expect(
      facetsOf({
        descriptionFacets: [linkFacet('https://a.example')],
        facets: [linkFacet('https://b.example')],
      }),
    ).toEqual([{ byteStart: 0, byteEnd: 7, uri: 'https://a.example' }])
  })

  it('caps the combined list', () => {
    const many = (offset: number) =>
      Array.from({ length: 200 }, (_, i) =>
        linkFacet('https://a.example', offset + i, offset + i + 1),
      )
    expect(
      facetsOf({ descriptionFacets: many(0), facets: many(1000) }),
    ).toHaveLength(256)
  })
})

describe('toEvent tags', () => {
  const tagsOf = (fields: Record<string, unknown>) =>
    toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      { name: 'Concert', createdAt: '2026-08-01T00:00:00.000Z', ...fields },
    )?.tags
  const tagFacet = (tag: unknown, byteStart = 0, byteEnd = 4) => ({
    index: { byteStart, byteEnd },
    features: [{ $type: 'app.bsky.richtext.facet#tag', tag }],
  })

  it('keeps the top-level tags array', () => {
    expect(tagsOf({ tags: ['jazz', ' drone ', ''] })).toEqual(['jazz', 'drone'])
  })

  it('reads tag facets from `facets`, even on a zero-length range', () => {
    expect(tagsOf({ facets: [tagFacet('SouthShore', 0, 0)] })).toEqual([
      'SouthShore',
    ])
  })

  it('reads tag facets from `descriptionFacets`', () => {
    expect(tagsOf({ descriptionFacets: [tagFacet('jazz')] })).toEqual(['jazz'])
  })

  it('merges every source, treating spellings as one tag', () => {
    expect(
      tagsOf({
        tags: ['Jazz', 'drone'],
        descriptionFacets: [tagFacet('jazz'), tagFacet('ambient')],
        facets: [tagFacet('DRONE'), tagFacet('noise')],
      }),
    ).toEqual(['Jazz', 'drone', 'ambient', 'noise'])
  })

  it('strips a leading # from a facet tag', () => {
    expect(tagsOf({ facets: [tagFacet('#jazz')] })).toEqual(['jazz'])
  })

  it('ignores other features and malformed facets', () => {
    expect(
      tagsOf({
        facets: [
          null,
          'nope',
          { features: 'nope' },
          tagFacet(42),
          tagFacet('   '),
          tagFacet('#'),
          {
            index: { byteStart: 0, byteEnd: 4 },
            features: [
              null,
              { $type: 'app.bsky.richtext.facet#link', uri: 'https://a' },
            ],
          },
        ],
      }),
    ).toEqual([])
  })

  it('bounds how many facet tags one record can store', () => {
    const facets = Array.from({ length: 300 }, (_, i) => tagFacet(`tag${i}`))
    expect(tagsOf({ facets })).toHaveLength(256)
  })
})

describe('toEvent', () => {
  it('carries the description link facets onto the event', () => {
    const event = toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      {
        name: 'Concert',
        createdAt: '2026-08-01T00:00:00.000Z',
        description: 'Biljetter via Tickster',
        descriptionFacets: [
          {
            index: { byteStart: 14, byteEnd: 22 },
            features: [
              { $type: 'app.bsky.richtext.facet#link', uri: 'https://t.co/x' },
            ],
          },
        ],
      },
    )
    expect(event?.descriptionFacets).toEqual([
      { byteStart: 14, byteEnd: 22, uri: 'https://t.co/x' },
    ])
  })

  it('leaves the field off an event whose record carries no facets', () => {
    const event = toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      { name: 'Concert', createdAt: '2026-08-01T00:00:00.000Z' },
    )
    expect(event).not.toBeNull()
    expect(event).not.toHaveProperty('descriptionFacets')
  })

  it('maps a calendar event with rich locations', () => {
    const event = toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      {
        name: 'Concert',
        createdAt: '2026-08-01T00:00:00.000Z',
        startsAt: '2026-09-01T19:00:00.000Z',
        locations: [
          {
            $type: 'community.lexicon.location.address',
            country: 'DE',
            locality: 'Berlin',
          },
          {
            $type: 'community.lexicon.location.geo',
            latitude: '52.52',
            longitude: '13.405',
          },
        ],
      },
    )
    expect(event).not.toBeNull()
    expect(event?.locations).toEqual([
      { locality: 'Berlin', country: 'DE' },
      { latitude: '52.52', longitude: '13.405' },
    ])
  })

  it('carries the media[] cover image onto the event', () => {
    const event = toEvent(
      'community.lexicon.calendar.event',
      'did:plc:abc',
      'rkey1',
      'cid1',
      {
        name: 'Concert',
        createdAt: '2026-08-01T00:00:00.000Z',
        media: [
          {
            $type: 'app.bsky.embed.images#image',
            image: {
              $type: 'blob',
              ref: { $link: 'bafkreicover' },
              mimeType: 'image/jpeg',
              size: 1,
            },
            alt: 'Poster',
          },
        ],
      },
    )
    expect(event?.image).toEqual({
      cid: 'bafkreicover',
      alt: 'Poster',
      mimeType: 'image/jpeg',
    })
  })

  it('rejects records without name or createdAt', () => {
    expect(
      toEvent('community.lexicon.calendar.event', 'did', 'rk', undefined, {
        name: 'x',
      }),
    ).toBeNull()
  })
})

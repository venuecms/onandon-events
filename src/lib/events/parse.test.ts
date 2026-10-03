import { describe, expect, it } from 'vitest'
import {
  EXTRAS_COLLECTION,
  extrasTargetUri,
  toArtists,
  toEvent,
  toImage,
  toLocations,
} from './parse'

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
        name: 'Fylkingen',
      },
    ])
    expect(locations).toEqual([
      { name: 'Fylkingen', latitude: '59.315', longitude: '18.032' },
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

describe('extrasTargetUri', () => {
  it("prefers the record's event strong ref", () => {
    const uri = extrasTargetUri('did:plc:abc', 'rkey1', {
      $type: EXTRAS_COLLECTION,
      event: 'at://did:plc:abc/community.lexicon.calendar.event/other',
    })
    expect(uri).toBe('at://did:plc:abc/community.lexicon.calendar.event/other')
  })

  it('falls back to the same-rkey calendar event uri', () => {
    const uri = extrasTargetUri('did:plc:abc', 'rkey1', {})
    expect(uri).toBe('at://did:plc:abc/community.lexicon.calendar.event/rkey1')
  })

  it('ignores non-at:// event values', () => {
    const uri = extrasTargetUri('did:plc:abc', 'rkey1', {
      event: 'https://example.com',
    })
    expect(uri).toBe('at://did:plc:abc/community.lexicon.calendar.event/rkey1')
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

describe('toEvent', () => {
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

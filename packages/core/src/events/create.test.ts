import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_COLLECTION } from '@onandon/events-contracts/primitives'
import { SignInRequiredError, UnlistableEventError } from '../errors.ts'
import { buildEventRecord, createEvent } from './create.ts'
import { toEvent } from './parse.ts'
import { addKnownRepo, upsertEvent } from './store.ts'
import type { AtprotoSession, UploadedBlob } from '../atproto/session.ts'
import type { CreateEventInput, GeocodedPlace } from '@onandon/events-contracts'

vi.mock('./store.ts', () => ({
  upsertEvent: vi.fn(async () => {}),
  addKnownRepo: vi.fn(async () => {}),
}))

const AUTHOR = 'did:plc:author'
const NOW = new Date('2026-11-17T09:00:00.000Z')

const BLOB: UploadedBlob = {
  $type: 'blob',
  ref: { $link: 'bafkreicover' },
  mimeType: 'image/jpeg',
  size: 1234,
}

type Created = { collection: string; record: Record<string, unknown> }
type Uploaded = { bytes: Uint8Array; mimeType: string }

function fakeSession(
  rkey = '3kcompose',
): AtprotoSession & { creates: Created[]; uploads: Uploaded[] } {
  const creates: Created[] = []
  const uploads: Uploaded[] = []
  return {
    did: AUTHOR,
    creates,
    uploads,
    async createRecord(input) {
      creates.push(input)
      return {
        uri: `at://${AUTHOR}/${input.collection}/${rkey}`,
        cid: 'bafyrec',
      }
    },
    async putRecord({ collection }) {
      throw new Error(`unexpected putRecord ${collection}`)
    },
    async deleteRecord({ collection }) {
      throw new Error(`unexpected deleteRecord ${collection}`)
    },
    async listRecords() {
      return { records: [] }
    },
    async uploadBlob(input) {
      uploads.push(input)
      return BLOB
    },
  }
}

const PLACE: GeocodedPlace = {
  label:
    'Fylkingen, Torkel Knutssonsgatan 2, Södermalm, Stockholm, 118 25, Sweden',
  name: 'Fylkingen',
  latitude: '59.3157',
  longitude: '18.0506',
  street: 'Torkel Knutssonsgatan 2',
  locality: 'Stockholm',
  region: 'Stockholm County',
  country: 'SE',
  postalCode: '118 25',
}

function request(overrides: Partial<CreateEventInput> = {}): CreateEventInput {
  return { name: 'Drone night', tags: [], ...overrides }
}

beforeEach(() => {
  vi.mocked(upsertEvent).mockClear()
  vi.mocked(addKnownRepo).mockClear()
})

describe('buildEventRecord', () => {
  it('writes a title-only event as the lexicon record it is', () => {
    expect(buildEventRecord(request(), null, NOW)).toEqual({
      $type: EVENT_COLLECTION,
      name: 'Drone night',
      createdAt: '2026-11-17T09:00:00.000Z',
    })
  })

  it('carries the basics the form asks for', () => {
    expect(
      buildEventRecord(
        request({
          description: 'Four hours of it',
          location: 'Fylkingen, Stockholm',
          startsAt: '2026-12-01T19:00:00.000Z',
          tags: ['drone', 'Noise'],
        }),
        null,
        NOW,
      ),
    ).toEqual({
      $type: EVENT_COLLECTION,
      name: 'Drone night',
      description: 'Four hours of it',
      startsAt: '2026-12-01T19:00:00.000Z',
      locations: [
        {
          $type: 'community.lexicon.location.address',
          name: 'Fylkingen, Stockholm',
        },
      ],
      tags: ['drone', 'Noise'],
      createdAt: '2026-11-17T09:00:00.000Z',
    })
  })

  it('carries an end time beside the start', () => {
    const record = buildEventRecord(
      request({
        startsAt: '2026-12-01T19:00:00.000Z',
        endsAt: '2026-12-01T23:30:00.000Z',
      }),
      null,
      NOW,
    )
    expect(record).toMatchObject({
      startsAt: '2026-12-01T19:00:00.000Z',
      endsAt: '2026-12-01T23:30:00.000Z',
    })
  })

  // The union's address member has no latitude and its geo member has no
  // street, so a located event is two entries for one place.
  it('writes a resolved place as an address and the coordinate beside it', () => {
    const record = buildEventRecord(
      request({ location: 'Fylkingen', place: PLACE }),
      null,
      NOW,
    )
    expect(record.locations).toEqual([
      {
        $type: 'community.lexicon.location.address',
        name: 'Fylkingen',
        street: 'Torkel Knutssonsgatan 2',
        locality: 'Stockholm',
        region: 'Stockholm County',
        country: 'SE',
        postalCode: '118 25',
      },
      {
        $type: 'community.lexicon.location.geo',
        latitude: '59.3157',
        longitude: '18.0506',
      },
    ])
  })

  // addressLines gives an unnamed coordinate to the one line a record renders,
  // where a named one has to match that line's name to be folded into it. The
  // compose form keeps the two in step by dropping the pin whenever the line
  // is retyped; `POST /v1/events` lets a client send a name of its own, and
  // this is the record that has to come out of it.
  it('leaves the coordinate unnamed, however the client named the venue', () => {
    const record = buildEventRecord(
      request({ location: 'The small room upstairs', place: PLACE }),
      null,
      NOW,
    )
    expect(record.locations).toMatchObject([
      { name: 'The small room upstairs' },
      { latitude: '59.3157', longitude: '18.0506' },
    ])
  })

  it('falls back to the geocoder name when the line is empty', () => {
    const record = buildEventRecord(request({ place: PLACE }), null, NOW)
    expect(record.locations).toMatchObject([{ name: 'Fylkingen' }, {}])
  })

  // An entry that is a `$type` and nothing else is what toLocations reads as
  // no entry at all, so the coordinate goes out on its own.
  it('writes only the coordinate for a place with nothing else to say', () => {
    const record = buildEventRecord(
      request({
        place: { label: 'Nowhere', latitude: '1', longitude: '1' },
      }),
      null,
      NOW,
    )
    expect(record.locations).toEqual([
      {
        $type: 'community.lexicon.location.geo',
        latitude: '1',
        longitude: '1',
      },
    ])
  })

  // The author's own coordinate has to survive the parser every ingest path
  // shares, or the map and the event page's [ map ] link never see it.
  it('round-trips both entries through toEvent', () => {
    const record = buildEventRecord(
      request({ location: 'Fylkingen', place: PLACE }),
      null,
      NOW,
    )
    expect(
      toEvent(EVENT_COLLECTION, AUTHOR, '3kcompose', 'bafyrec', record)
        ?.locations,
    ).toEqual([
      {
        name: 'Fylkingen',
        street: 'Torkel Knutssonsgatan 2',
        locality: 'Stockholm',
        region: 'Stockholm County',
        country: 'SE',
        postalCode: '118 25',
      },
      { latitude: '59.3157', longitude: '18.0506' },
    ])
  })

  it('embeds the cover the way this app ingests one', () => {
    const record = buildEventRecord(
      request({
        image: {
          base64: 'AAAA',
          mimeType: 'image/jpeg',
          alt: 'a poster',
          width: 1600,
          height: 900,
        },
      }),
      BLOB,
      NOW,
    )
    expect(record.media).toEqual([
      {
        $type: 'app.bsky.embed.images#image',
        image: BLOB,
        alt: 'a poster',
        aspectRatio: { width: 1600, height: 900 },
      },
    ])
  })

  // The author's own cover has to survive the round trip through the parser
  // every ingest path shares, or it is invisible on the page they land on.
  it('round-trips through toEvent as a stored cover', () => {
    const record = buildEventRecord(
      request({
        image: { base64: 'AAAA', mimeType: 'image/jpeg', alt: 'a poster' },
      }),
      BLOB,
      NOW,
    )
    expect(
      toEvent(EVENT_COLLECTION, AUTHOR, '3kcompose', 'bafyrec', record)?.image,
    ).toEqual({ cid: 'bafkreicover', alt: 'a poster', mimeType: 'image/jpeg' })
  })
})

describe('createEvent', () => {
  it('refuses a signed-out compose rather than writing anything', async () => {
    await expect(createEvent(async () => null, request())).rejects.toThrow(
      SignInRequiredError,
    )
    expect(upsertEvent).not.toHaveBeenCalled()
  })

  it('publishes to the viewer repo and answers where the record landed', async () => {
    const session = fakeSession()
    const created = await createEvent(async () => session, request(), NOW)
    expect(created).toEqual({
      did: AUTHOR,
      rkey: '3kcompose',
      uri: `at://${AUTHOR}/${EVENT_COLLECTION}/3kcompose`,
    })
    expect(session.creates.map((c) => c.collection)).toEqual([EVENT_COLLECTION])
  })

  it('indexes the record so its own page can serve it', async () => {
    const session = fakeSession()
    await createEvent(async () => session, request({ tags: ['drone'] }), NOW)
    expect(vi.mocked(upsertEvent).mock.calls[0]?.[0]).toMatchObject({
      uri: `at://${AUTHOR}/${EVENT_COLLECTION}/3kcompose`,
      did: AUTHOR,
      rkey: '3kcompose',
      cid: 'bafyrec',
      name: 'Drone night',
      tags: ['drone'],
      source: 'atproto',
    })
    expect(addKnownRepo).toHaveBeenCalledWith(AUTHOR)
  })

  // The record is in the author's repo whatever the index did with it, and
  // ingest re-reads the repo. Raising here would report a publish that
  // happened as one that failed.
  it('still reports success when the index write fails', async () => {
    vi.mocked(upsertEvent).mockRejectedValueOnce(new Error('pg is down'))
    const created = await createEvent(async () => fakeSession(), request(), NOW)
    expect(created.rkey).toBe('3kcompose')
  })

  // The index drops anything past its horizon on the way in and again on every
  // read, so publishing one would send the author to a page that 404s.
  it('refuses a start the index will not carry, before writing anything', async () => {
    const session = fakeSession()
    await expect(
      createEvent(
        async () => session,
        request({
          startsAt: '2016-12-01T19:00:00.000Z',
          image: { base64: 'AQIDBA==', mimeType: 'image/png' },
        }),
        NOW,
      ),
    ).rejects.toThrow(UnlistableEventError)
    expect({ creates: session.creates, uploads: session.uploads }).toEqual({
      creates: [],
      uploads: [],
    })
    expect(upsertEvent).not.toHaveBeenCalled()
  })

  // The horizon reads the later of the two, so a run that began outside it and
  // ends inside it is still on — and refusing it would be refusing a festival
  // for its opening night.
  it('takes a long run whose end is inside the horizon', async () => {
    const created = await createEvent(
      async () => fakeSession(),
      request({
        startsAt: '2026-10-01T19:00:00.000Z',
        endsAt: '2026-11-20T19:00:00.000Z',
      }),
      NOW,
    )
    expect(created.rkey).toBe('3kcompose')
  })

  it('takes an event with no start at all, which the feed still lists', async () => {
    const created = await createEvent(async () => fakeSession(), request(), NOW)
    expect(created.rkey).toBe('3kcompose')
  })

  it('uploads the cover before the record, as the bytes it decodes to', async () => {
    const session = fakeSession()
    await createEvent(
      async () => session,
      request({ image: { base64: 'AQIDBA==', mimeType: 'image/png' } }),
      NOW,
    )
    expect(session.uploads).toEqual([
      { bytes: Uint8Array.from([1, 2, 3, 4]), mimeType: 'image/png' },
    ])
    expect(session.creates[0]?.record.media).toEqual([
      { $type: 'app.bsky.embed.images#image', image: BLOB, alt: '' },
    ])
  })

  // A record published without the cover the author picked is worse than a
  // compose they can retry.
  it('does not publish a record when the cover upload fails', async () => {
    const session = fakeSession()
    session.uploadBlob = async () => {
      throw new Error('blob too large')
    }
    await expect(
      createEvent(
        async () => session,
        request({ image: { base64: 'AQIDBA==', mimeType: 'image/png' } }),
        NOW,
      ),
    ).rejects.toThrow('blob too large')
    expect(session.creates).toEqual([])
  })
})

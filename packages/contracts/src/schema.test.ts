import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import {
  CARD_EVENT_OMITS,
  cardEventSchema,
  claimInputInputSchema,
  createEventInputInputSchema,
  EVENT_FIELD_MAX,
  EVENT_IMAGE_BYTES_MAX,
  EVENT_TAGS_MAX,
  discoveryPrefsInputSchema,
  eventFiltersInputSchema,
  eventsRequestInputSchema,
  facetRequestInputSchema,
  followPackInputInputSchema,
  LEAN_EVENT_OMITS,
  leanEventSchema,
  omitMask,
  venueEventSchema,
} from './index.ts'

import * as contracts from './index.ts'

describe('rejection', () => {
  // A transform that throws escapes safeParse, which under Hono is a 500 for
  // what is really a 400. Every coercion must report through the issue list
  // instead, so this covers each schema whose rules live in its coercion.
  const rejecting: Array<[string, z.ZodType, unknown]> = [
    [
      'claim: non-string name',
      claimInputInputSchema,
      { did: 'did:plc:a', name: 5 },
    ],
    [
      'claim: over-long name',
      claimInputInputSchema,
      { did: 'did:plc:a', name: 'x'.repeat(200) },
    ],
    [
      'claim: unsafe link',
      claimInputInputSchema,
      { did: 'did:plc:a', url: 'javascript:1' },
    ],
    ['claim: all blank', claimInputInputSchema, { did: 'did:plc:a' }],
    ['prefs: missing interests', discoveryPrefsInputSchema, {}],
    [
      'prefs: too many interests',
      discoveryPrefsInputSchema,
      { interests: Array(200).fill('x') },
    ],
    [
      'prefs: non-string interests',
      discoveryPrefsInputSchema,
      { interests: [1] },
    ],
    ['pack: missing dids', followPackInputInputSchema, {}],
    ['pack: empty dids', followPackInputInputSchema, { dids: [] }],
    [
      'pack: too many dids',
      followPackInputInputSchema,
      { dids: Array.from({ length: 9 }, (_, i) => `did:plc:a${i}`) },
    ],
    ['facet: unknown kind', facetRequestInputSchema, { facet: 'venue' }],
    ['compose: no title', createEventInputInputSchema, { name: '   ' }],
    [
      'compose: over-long title',
      createEventInputInputSchema,
      { name: 'x'.repeat(EVENT_FIELD_MAX.name + 1) },
    ],
    [
      'compose: too many tags',
      createEventInputInputSchema,
      {
        name: 'Show',
        tags: Array.from({ length: EVENT_TAGS_MAX + 1 }, (_, i) => `t${i}`),
      },
    ],
    [
      'compose: a wall clock with no zone',
      createEventInputInputSchema,
      { name: 'Show', startsAt: '2026-12-01T20:00' },
    ],
    [
      'compose: a cover that is not an object',
      createEventInputInputSchema,
      { name: 'Show', image: 'data:image/png;base64,iVBOR' },
    ],
    [
      'compose: a cover in an unsupported format',
      createEventInputInputSchema,
      { name: 'Show', image: { base64: 'AAAA', mimeType: 'image/gif' } },
    ],
    [
      'compose: a cover that is not base64',
      createEventInputInputSchema,
      {
        name: 'Show',
        image: { base64: 'not base64!', mimeType: 'image/jpeg' },
      },
    ],
    [
      'compose: a cover over the byte cap',
      createEventInputInputSchema,
      {
        name: 'Show',
        image: {
          base64: 'A'.repeat(4 * Math.ceil(EVENT_IMAGE_BYTES_MAX / 3) + 4),
          mimeType: 'image/jpeg',
        },
      },
    ],
    // An end with no start names no interval, and the feed sorts by the start.
    [
      'compose: an end time with no start',
      createEventInputInputSchema,
      { name: 'Show', endsAt: '2026-12-01T23:00:00.000Z' },
    ],
    [
      'compose: an end before its start',
      createEventInputInputSchema,
      {
        name: 'Show',
        startsAt: '2026-12-01T23:00:00.000Z',
        endsAt: '2026-12-01T19:00:00.000Z',
      },
    ],
    [
      'compose: an end equal to its start',
      createEventInputInputSchema,
      {
        name: 'Show',
        startsAt: '2026-12-01T19:00:00.000Z',
        endsAt: '2026-12-01T19:00:00.000Z',
      },
    ],
    [
      'compose: a place that is not an object',
      createEventInputInputSchema,
      { name: 'Show', place: '59.3,18.0' },
    ],
    [
      'compose: a place with no coordinate',
      createEventInputInputSchema,
      { name: 'Show', place: { label: 'Fylkingen' } },
    ],
    // The 0,0 sentinel, which is a missing coordinate rather than a place.
    [
      'compose: a place at null island',
      createEventInputInputSchema,
      {
        name: 'Show',
        place: { label: 'Nowhere', latitude: '0', longitude: '0' },
      },
    ],
    [
      'compose: a place outside WGS84',
      createEventInputInputSchema,
      {
        name: 'Show',
        place: { label: 'Up there', latitude: '95.1', longitude: '18.0' },
      },
    ],
    [
      'compose: a place whose coordinate is not a number',
      createEventInputInputSchema,
      {
        name: 'Show',
        place: { label: 'East', latitude: 'east', longitude: '18.0' },
      },
    ],
  ]

  it.each(rejecting)(
    '%s is an issue, not a thrown error',
    (_name, schema, input) => {
      const result = schema.safeParse(input)
      expect({
        success: result.success,
        issues: result.success ? 0 : result.error.issues.length > 0,
      }).toEqual({ success: false, issues: true })
    },
  )

  it.each(rejecting)(
    '%s still throws a ZodError from parse',
    (_name, schema, input) => {
      expect(() => schema.parse(input)).toThrow(z.ZodError)
    },
  )

  // The sentences the coercers threw survive into the issue list, so a
  // caller that showed the message still shows the same words.
  it.each([
    ['name must be a string', { did: 'did:plc:a', name: 5 }],
    ['name is too long', { did: 'did:plc:a', name: 'x'.repeat(200) }],
    ['link must be an http(s) URL', { did: 'did:plc:a', url: 'javascript:1' }],
    ['add a name, about, or link to claim this page', { did: 'did:plc:a' }],
  ])('claim rejection says %s', (message, input) => {
    expect(() => claimInputInputSchema.parse(input)).toThrow(message)
  })

  // `reject` hands back zod's abort sentinel, which is a truthy object. A
  // coercion that carried on after one assigned it as a field's value, so a
  // numeric url was reported as both "must be a string" and "must be an
  // http(s) URL" — two issues naming one field, the second of them about a
  // value the request never sent.
  it.each([
    [
      'a non-string link',
      { did: 'did:plc:a', url: 5 },
      'link must be a string',
    ],
    [
      'an over-long link',
      { did: 'did:plc:a', url: `https://e.org/${'x'.repeat(500)}` },
      'link is too long',
    ],
    [
      'a non-string name with a bad link behind it',
      { did: 'did:plc:a', name: 5, url: 'javascript:1' },
      'name must be a string',
    ],
  ])('reports one issue for %s', (_name, input, message) => {
    const result = claimInputInputSchema.safeParse(input)
    expect(
      result.success ? [] : result.error.issues.map((issue) => issue.message),
    ).toEqual([message])
  })
})

describe('event payload shapes', () => {
  const EVENT = {
    uri: 'at://did:plc:a/events.atoll.event/1',
    did: 'did:plc:a',
    rkey: '1',
    name: 'A night',
    description: 'prose',
    descriptionFacets: [{ byteStart: 0, byteEnd: 5, uri: 'https://e.org' }],
    createdAt: '2026-01-01T00:00:00Z',
    locations: [{ name: 'Fylkingen', locality: 'Stockholm' }],
    uris: [{ uri: 'https://e.org/tickets' }],
    tags: ['drone'],
    image: { cid: 'bafy' },
    source: 'atproto' as const,
  }

  it('accepts a full event', () => {
    expect(venueEventSchema.parse(EVENT)).toEqual(EVENT)
  })

  it('drops exactly the lean omissions', () => {
    expect(Object.keys(leanEventSchema.parse(EVENT)).sort()).toEqual(
      Object.keys(EVENT)
        .filter((k) => !(LEAN_EVENT_OMITS as readonly string[]).includes(k))
        .sort(),
    )
  })

  it('drops exactly the card omissions, keeping the image', () => {
    const card = cardEventSchema.parse(EVENT)
    expect(Object.keys(card).sort()).toEqual(
      Object.keys(EVENT)
        .filter((k) => !(CARD_EVENT_OMITS as readonly string[]).includes(k))
        .sort(),
    )
    expect(card.image).toEqual({ cid: 'bafy' })
  })

  it('rejects an unknown mode', () => {
    expect(
      venueEventSchema.safeParse({ ...EVENT, mode: 'astral' }).success,
    ).toBe(false)
  })

  it('omitMask covers each listed key', () => {
    expect(omitMask(LEAN_EVENT_OMITS)).toEqual({
      description: true,
      descriptionFacets: true,
      uris: true,
      image: true,
    })
  })
})

describe('openapi metadata', () => {
  // The spec in VEN-1115 is generated from these, and a schema with no id
  // lands in it as an inline anonymous object rather than a named component.
  // Excluded by shape, not by name: a `coerced()` pipe is a ZodPipe, and the
  // id belongs on the contract it validates into — naming the pipe too would
  // put two components in the spec for one payload. Filtering on an
  // `InputSchema` suffix instead skipped eight real contracts whose own names
  // end that way (claimInputSchema, loginInputSchema, rsvpInputSchema, …),
  // which is the kind of hole that reads exactly like success.
  const named: Array<{ name: string; schema: z.ZodType }> = Object.entries(
    contracts,
  ).flatMap(([name, value]) =>
    name.endsWith('Schema') &&
    value instanceof z.ZodType &&
    !(value instanceof z.ZodPipe)
      ? [{ name, schema: value }]
      : [],
  )

  it('finds the exported schemas', () => {
    expect(named.length).toBeGreaterThan(40)
  })

  it.each(named)('$name carries an id', ({ schema }) => {
    expect(typeof schema.meta()?.id).toBe('string')
  })

  it('gives every schema a distinct id', () => {
    const ids = named.map(({ schema }) => schema.meta()?.id)
    expect(ids.length - new Set(ids).size).toBe(0)
  })

  // An id'd schema generates as a $ref into $defs, which is what makes it a
  // reusable component in the spec rather than an inlined anonymous object.
  type Def = { properties?: Record<string, unknown>; required?: Array<string> }

  const defsOf = (schema: z.ZodType) => {
    const json = z.toJSONSchema(schema, { io: 'output' }) as {
      $ref?: string
      $defs?: Record<string, Def | undefined>
    }
    return { ref: json.$ref, defs: json.$defs ?? {} }
  }

  it('generates the event payload as a component, not an inline object', () => {
    const { ref, defs } = defsOf(venueEventSchema)
    expect(ref).toBe('#/$defs/VenueEvent')
    expect(defs.VenueEvent?.required).toContain('uri')
    expect(defs.VenueEvent?.required).not.toContain('description')
    // The nested schemas come along as components of their own.
    expect(Object.keys(defs)).toEqual(
      expect.arrayContaining(['EventLocation', 'EventImage', 'EventMode']),
    )
  })

  it('generates a coerced input by reading through the pipe', () => {
    const { defs } = defsOf(eventsRequestInputSchema)
    expect(Object.keys(defs.EventsRequest?.properties ?? {}).sort()).toEqual([
      'artist',
      'city',
      'cursor',
      'lat',
      'limit',
      'lng',
      'location',
      'mode',
      'q',
      'radius',
      'tag',
    ])
  })
})

describe('coerced inputs keep the keys their coercers set', () => {
  // The app reads these by property, never by Object.keys, but the pipe is
  // what makes an absent param come back as a present `undefined` — and the
  // equivalence suite compares with toEqual, which forgives the difference.
  // Asserted here so a schema that silently started dropping keys is caught.
  it('fills every filter key from an empty request', () => {
    expect(Object.keys(eventFiltersInputSchema.parse({})).sort()).toEqual([
      'artist',
      'city',
      'lat',
      'lng',
      'location',
      'mode',
      'q',
      'radius',
      'tag',
    ])
  })

  it('composes a title-only event, with tags as an empty list', () => {
    expect(
      createEventInputInputSchema.parse({ name: '  Drone night  ' }),
    ).toEqual({
      name: 'Drone night',
      description: undefined,
      location: undefined,
      startsAt: undefined,
      endsAt: undefined,
      place: undefined,
      tags: [],
      image: undefined,
    })
  })

  it('takes an end time after the start', () => {
    expect(
      createEventInputInputSchema.parse({
        name: 'Show',
        startsAt: '2026-12-01T19:00:00.000Z',
        endsAt: '2026-12-01T23:30:00.000Z',
      }).endsAt,
    ).toBe('2026-12-01T23:30:00.000Z')
  })

  it('keeps a resolved place whole, trimming each field', () => {
    expect(
      createEventInputInputSchema.parse({
        name: 'Show',
        place: {
          label: ' Fylkingen, Stockholm, Sweden ',
          name: ' Fylkingen ',
          latitude: ' 59.3157 ',
          longitude: '18.0506',
          street: 'Torkel Knutssonsgatan 2',
          locality: 'Stockholm',
          country: 'SE',
          postalCode: '118 25',
        },
      }).place,
    ).toEqual({
      label: 'Fylkingen, Stockholm, Sweden',
      name: 'Fylkingen',
      latitude: '59.3157',
      longitude: '18.0506',
      street: 'Torkel Knutssonsgatan 2',
      locality: 'Stockholm',
      region: undefined,
      country: 'SE',
      postalCode: '118 25',
    })
  })

  it.each([
    ['the Z the web form sends', '2026-12-01T19:00:00.000Z'],
    [
      'an RFC 3339 offset another client publishes',
      '2026-12-01T20:00:00+01:00',
    ],
  ])('takes a start written as %s', (_name, startsAt) => {
    expect(
      createEventInputInputSchema.parse({ name: 'Show', startsAt }).startsAt,
    ).toBe(startsAt)
  })

  it('normalizes the tags a viewer typed', () => {
    expect(
      createEventInputInputSchema.parse({
        name: 'Show',
        tags: ['  #Drone ', 'drone', '', 'Noise'],
      }).tags,
    ).toEqual(['Drone', 'Noise'])
  })

  it('keeps a cover whole', () => {
    expect(
      createEventInputInputSchema.parse({
        name: 'Show',
        image: {
          base64: 'AAAA',
          mimeType: 'image/jpeg',
          alt: ' a poster ',
          width: 1600,
          height: 900,
        },
      }).image,
    ).toEqual({
      base64: 'AAAA',
      mimeType: 'image/jpeg',
      alt: 'a poster',
      width: 1600,
      height: 900,
    })
  })

  it('fills the paging keys too', () => {
    expect(Object.keys(eventsRequestInputSchema.parse({})).sort()).toEqual([
      'artist',
      'city',
      'cursor',
      'lat',
      'limit',
      'lng',
      'location',
      'mode',
      'q',
      'radius',
      'tag',
    ])
  })
})

import * as z from 'zod'
import { coerceEventFilters, coerceUrlFilters } from './coerce.ts'
import {
  CARD_EVENT_OMITS,
  EVENT_FIELD_MAX,
  EVENT_IMAGE_BYTES_MAX,
  EVENT_IMAGE_MIME_TYPES,
  EVENT_MODES,
  EVENT_TAGS_MAX,
  FACET_KINDS,
  GEOCODE_RESULTS_MAX,
  LEAN_EVENT_OMITS,
} from './constants.ts'
import {
  base64Bytes,
  cleanParam,
  cleanStr,
  clampLimit,
  GEO_GRID_DEG,
  isBase64,
  isRecord,
  normalizeEventTags,
  numberParam,
  usableCoordStrings,
} from './primitives.ts'
import { coerced, omitMask, reject } from './schema.ts'
import type { CoerceCtx } from './schema.ts'

export const eventModeSchema = z
  .enum(EVENT_MODES)
  .meta({ id: 'EventMode', example: 'inperson' })

export type { EventMode } from './constants.ts'

// The lexicon's five location variants flattened; `$type` is not kept because
// publishers omit it. Coordinates stay strings, as published. The identifiers
// are parsed though unread: ingest is the only moment they exist.
export const eventLocationSchema = z
  .object({
    name: z.string().optional(),
    latitude: z.string().optional(),
    longitude: z.string().optional(),
    altitude: z.string().optional(),
    street: z.string().optional(),
    locality: z.string().optional(),
    region: z.string().optional(),
    country: z.string().optional(),
    postalCode: z.string().optional(),
    uri: z.string().optional(),
    fsqPlaceId: z.string().optional(),
    h3: z.string().optional(),
  })
  .meta({
    id: 'EventLocation',
    example: { name: 'Fylkingen', locality: 'Stockholm', country: 'SE' },
  })

export type EventLocation = z.infer<typeof eventLocationSchema>

export const eventUriSchema = z
  .object({ uri: z.string(), name: z.string().optional() })
  .meta({ id: 'EventUri', example: { uri: 'https://example.org/tickets' } })

export type EventUri = z.infer<typeof eventUriSchema>

// A link the description text does not carry (VenueCMS publishes the URL only
// as a facet). Byte offsets, per the facet lexicon, not character indices.
export const eventFacetSchema = z
  .object({
    byteStart: z.number().int(),
    byteEnd: z.number().int(),
    uri: z.string(),
  })
  .meta({ id: 'EventFacet' })

export type EventFacet = z.infer<typeof eventFacetSchema>

export const eventArtistSchema = z
  .object({
    name: z.string(),
    order: z.number(),
    url: z.string().optional(),
    image: z.string().optional(),
    uri: z.string().optional(),
  })
  .meta({ id: 'EventArtist', example: { name: 'Sote', order: 0 } })

export type EventArtist = z.infer<typeof eventArtistSchema>

export const eventImageSchema = z
  .object({
    cid: z.string(),
    alt: z.string().optional(),
    mimeType: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
  })
  .meta({ id: 'EventImage' })

export type EventImage = z.infer<typeof eventImageSchema>

// One unit, because the sidecar is written and deleted whole.
export const eventExtrasSchema = z
  .object({
    artists: z.array(eventArtistSchema),
    // Not the publishing repo (shared venuecms.com identity) nor the location
    // (a venue books rooms it does not own).
    venueName: z.string().optional(),
  })
  .meta({ id: 'EventExtras' })

export type EventExtras = z.infer<typeof eventExtrasSchema>

export const venueEventSchema = z
  .object({
    uri: z.string(),
    cid: z.string().optional(),
    did: z.string(),
    rkey: z.string(),
    name: z.string(),
    description: z.string().optional(),
    // Absent rather than empty when the record published none.
    descriptionFacets: z.array(eventFacetSchema).optional(),
    createdAt: z.string(),
    startsAt: z.string().optional(),
    endsAt: z.string().optional(),
    mode: eventModeSchema.optional(),
    status: z.string().optional(),
    locations: z.array(eventLocationSchema),
    uris: z.array(eventUriSchema),
    tags: z.array(z.string()),
    image: eventImageSchema.optional(),
    artists: z.array(eventArtistSchema).optional(),
    // Overlaid from the sidecar at read time, never stored: the records arrive in either order.
    venueName: z.string().optional(),
    source: z.enum(['atproto', 'local']),
  })
  .meta({ id: 'VenueEvent' })

export type VenueEvent = z.infer<typeof venueEventSchema>

// Omitted from the type so reading a dropped field is a compile error.
export const leanEventSchema = venueEventSchema
  .omit(omitMask(LEAN_EVENT_OMITS))
  .meta({ id: 'LeanEvent' })

export type LeanEvent = z.infer<typeof leanEventSchema>

export const cardEventSchema = venueEventSchema
  .omit(omitMask(CARD_EVENT_OMITS))
  .meta({ id: 'CardEvent' })

export type CardEvent = z.infer<typeof cardEventSchema>

// Read values, not request values: the pair is snapped before it is searched.
const GRID_NOTE = `Snapped to a ${GEO_GRID_DEG}° grid (~1km) before the search runs, so a page can be shared by everyone asking about the same place.`

export const eventFiltersSchema = z
  .object({
    q: z.string().optional(),
    location: z.string().optional(),
    mode: z.string().optional(),
    // Absent rather than empty when nothing is selected.
    tag: z.array(z.string()).optional(),
    artist: z.string().optional(),
    // Numbers, not strings: the router JSON round-trips search params, so a
    // string here becomes `?lat="52.5"`.
    lat: z.number().optional().meta({ description: GRID_NOTE }),
    lng: z.number().optional().meta({ description: GRID_NOTE }),
    radius: z.number().optional(),
    // Display-only: the geo filter reads lat/lng.
    city: z.string().optional(),
  })
  .meta({ id: 'EventFilters', example: { q: 'drone', city: 'Stockholm' } })

export type EventFilters = z.infer<typeof eventFiltersSchema>

export const urlFiltersInputSchema = coerced(
  coerceUrlFilters,
  eventFiltersSchema,
)

export const eventFiltersInputSchema = coerced(
  coerceEventFilters,
  eventFiltersSchema,
)

// Standalone because the venue page takes these off the query and the DID off the path.
export const pageRequestSchema = z
  .object({
    cursor: z.string().optional(),
    limit: z.number().optional(),
  })
  .meta({ id: 'PageRequest' })

export type PageRequest = z.infer<typeof pageRequestSchema>

export function coercePageRequest(data: Record<string, unknown>): PageRequest {
  return { cursor: cleanParam(data.cursor), limit: numberParam(data.limit) }
}

export const pageRequestInputSchema = coerced(
  coercePageRequest,
  pageRequestSchema,
)

export const eventsRequestSchema = eventFiltersSchema
  .extend(pageRequestSchema.shape)
  .meta({ id: 'EventsRequest' })

export type EventsRequest = z.infer<typeof eventsRequestSchema>

export const eventsRequestInputSchema = coerced(
  (data) => ({ ...coerceEventFilters(data), ...coercePageRequest(data) }),
  eventsRequestSchema,
)

export const eventsPayloadSchema = z
  .object({
    events: z.array(cardEventSchema),
    nextCursor: z.string().nullable(),
    // On a cursor page, counts only from the cursor forward.
    matched: z.number(),
    // Kept on the wire though always true now: the UI renders a floor as "N+".
    matchedExact: z.boolean(),
    // First page only; optional so a cursor page can't read a plausible zero.
    total: z.number().optional(),
    modes: z.array(z.string()).optional(),
  })
  .meta({ id: 'EventsPayload' })

export type EventsPayload = z.infer<typeof eventsPayloadSchema>

export const facetKindSchema = z
  .enum(FACET_KINDS)
  .meta({ id: 'FacetKind', example: 'city' })

export type { FacetKind } from './constants.ts'

export const facetOptionSchema = z
  .object({
    value: z.string(),
    count: z.number(),
    lat: z.number().optional(),
    lng: z.number().optional(),
  })
  .meta({ id: 'FacetOption', example: { value: 'Stockholm', count: 42 } })

export type FacetOption = z.infer<typeof facetOptionSchema>

export const DEFAULT_FACET_LIMIT = 20
export const MAX_FACET_LIMIT = 50

export const facetRequestSchema = z
  .object({
    facet: facetKindSchema,
    q: z.string(),
    limit: z.number().int(),
  })
  .meta({ id: 'FacetRequest' })

export type FacetRequest = z.infer<typeof facetRequestSchema>

export const facetRequestInputSchema = coerced(
  (data) => ({
    facet: data.facet,
    q: typeof data.q === 'string' ? data.q.trim() : '',
    limit: clampLimit(
      numberParam(data.limit),
      DEFAULT_FACET_LIMIT,
      MAX_FACET_LIMIT,
    ),
  }),
  facetRequestSchema,
)

// Only `facet` is required here; `FacetRequest` is the resolved shape with defaults filled.
export const facetQuerySchema = z
  .object({
    facet: facetKindSchema,
    q: z.string().optional(),
    // Not `.int()`: `clampLimit` truncates, as sibling routes do.
    limit: z.number().optional(),
  })
  .meta({ id: 'FacetQuery', example: { facet: 'city', q: 'sto' } })

export type FacetQuery = z.infer<typeof facetQuerySchema>

export const facetQueryInputSchema = coerced(
  (data) => ({
    facet: data.facet,
    q: cleanStr(data.q),
    limit: numberParam(data.limit),
  }),
  facetQuerySchema,
)

export function facetRequestOf(query: FacetQuery): FacetRequest {
  return {
    facet: query.facet,
    q: query.q?.trim() ?? '',
    limit: clampLimit(query.limit, DEFAULT_FACET_LIMIT, MAX_FACET_LIMIT),
  }
}

export const eventRefSchema = z
  .object({ did: z.string(), rkey: z.string() })
  .meta({
    id: 'EventRef',
    example: { did: 'did:plc:abc123', rkey: '3k2hq7x' },
  })

export type EventRef = z.infer<typeof eventRefSchema>

// String() rather than a type check: a numeric rkey still addresses the record meant.
export const eventRefInputSchema = coerced(
  (data) => ({ did: String(data.did), rkey: String(data.rkey) }),
  eventRefSchema,
)

// Base64 because the request is JSON. The bytes go to the author's PDS; the index keeps the CID.
export const eventCoverSchema = z
  .object({
    base64: z
      .string()
      .refine(isBase64, 'the cover is not base64')
      .refine(
        (value) => base64Bytes(value) <= EVENT_IMAGE_BYTES_MAX,
        'the cover is too large',
      ),
    mimeType: z.enum(EVENT_IMAGE_MIME_TYPES),
    alt: z.string().max(EVENT_FIELD_MAX.alt).optional(),
    // Written as `aspectRatio`, so a card can reserve its box before the image loads.
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })
  .meta({ id: 'EventCover' })

export type EventCover = z.infer<typeof eventCoverSchema>

// Becomes two `locations[]` entries: the address and the coordinate. Coordinates
// are strings as published, checked as a pair since 0,0 only exists as a pair.
export const geocodedPlaceSchema = z
  .object({
    label: z.string().min(1).max(EVENT_FIELD_MAX.placeLabel),
    /** Becomes the entry's `name`. */
    name: z.string().max(EVENT_FIELD_MAX.location).optional(),
    latitude: z.string(),
    longitude: z.string(),
    street: z.string().max(EVENT_FIELD_MAX.location).optional(),
    locality: z.string().max(EVENT_FIELD_MAX.location).optional(),
    region: z.string().max(EVENT_FIELD_MAX.location).optional(),
    country: z.string().max(EVENT_FIELD_MAX.location).optional(),
    postalCode: z.string().max(EVENT_FIELD_MAX.location).optional(),
  })
  .refine(
    ({ latitude, longitude }) => usableCoordStrings(latitude, longitude),
    'the coordinates are not a place on earth',
  )
  .meta({
    id: 'GeocodedPlace',
    example: {
      label: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm, Sweden',
      name: 'Fylkingen',
      latitude: '59.3157',
      longitude: '18.0506',
      locality: 'Stockholm',
      country: 'SE',
    },
  })

export type GeocodedPlace = z.infer<typeof geocodedPlaceSchema>

export const geocodeRequestSchema = z
  .object({ query: z.string().min(1).max(EVENT_FIELD_MAX.location) })
  .meta({ id: 'GeocodeRequest', example: { query: 'Fylkingen, Stockholm' } })

export type GeocodeRequest = z.infer<typeof geocodeRequestSchema>

export const geocodeRequestInputSchema = coerced(
  (data) => ({
    query: typeof data.query === 'string' ? data.query.trim() : '',
  }),
  geocodeRequestSchema,
)

// An empty list is a successful "nowhere"; a provider failure is raised instead.
export const geocodeResultSchema = z
  .object({ places: z.array(geocodedPlaceSchema).max(GEOCODE_RESULTS_MAX) })
  .meta({ id: 'GeocodeResult' })

export type GeocodeResult = z.infer<typeof geocodeResultSchema>

// Only the title is required: a record with no `startsAt` still serves.
export const createEventInputSchema = z
  .object({
    name: z.string().min(1).max(EVENT_FIELD_MAX.name),
    description: z.string().max(EVENT_FIELD_MAX.description).optional(),
    location: z.string().max(EVENT_FIELD_MAX.location).optional(),
    // An instant. `offset: true` because other clients publish `+01:00`, not Z.
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    place: geocodedPlaceSchema.optional(),
    tags: z
      .array(z.string().min(1).max(EVENT_FIELD_MAX.tag))
      .max(EVENT_TAGS_MAX),
    image: eventCoverSchema.optional(),
  })
  // An end with no start names no interval; the feed reads only the start.
  .refine(
    ({ startsAt, endsAt }) => endsAt === undefined || startsAt !== undefined,
    'an end time needs a start time',
  )
  .refine(
    ({ startsAt, endsAt }) =>
      startsAt === undefined ||
      endsAt === undefined ||
      Date.parse(endsAt) > Date.parse(startsAt),
    'the end time is not after the start time',
  )
  .meta({
    id: 'CreateEventInput',
    example: {
      name: 'Drone night',
      location: 'Fylkingen, Stockholm',
      tags: ['drone', 'experimental'],
    },
  })

export type CreateEventInput = z.infer<typeof createEventInputSchema>

// Takes a known object so it cannot reject; the caller never carries zod's abort sentinel.
function coerceCover(value: Record<string, unknown>): EventCover {
  return {
    base64: typeof value.base64 === 'string' ? value.base64 : '',
    // Left as it arrived so the enum names an unsupported type.
    mimeType: value.mimeType as EventCover['mimeType'],
    alt: cleanStr(value.alt),
    width: numberParam(value.width),
    height: numberParam(value.height),
  }
}

function coercePlace(value: Record<string, unknown>): GeocodedPlace {
  return {
    label: typeof value.label === 'string' ? value.label.trim() : '',
    name: cleanStr(value.name),
    // '' rather than undefined, which would read as an omitted optional field.
    latitude: typeof value.latitude === 'string' ? value.latitude.trim() : '',
    longitude:
      typeof value.longitude === 'string' ? value.longitude.trim() : '',
    street: cleanStr(value.street),
    locality: cleanStr(value.locality),
    region: cleanStr(value.region),
    country: cleanStr(value.country),
    postalCode: cleanStr(value.postalCode),
  }
}

// Refuses a non-object outright, rather than reporting each of its fields missing.
function nestedObject(
  value: unknown,
  what: string,
  ctx: CoerceCtx,
): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value) || Array.isArray(value)) {
    return reject(ctx, `the ${what} is not an object`)
  }
  return value
}

export const createEventInputInputSchema = coerced((data, ctx) => {
  const place = nestedObject(data.place, 'place', ctx)
  const cover = nestedObject(data.image, 'cover', ctx)
  return {
    name: typeof data.name === 'string' ? data.name.trim() : '',
    description: cleanStr(data.description),
    location: cleanStr(data.location),
    startsAt: cleanStr(data.startsAt),
    endsAt: cleanStr(data.endsAt),
    tags: normalizeEventTags(Array.isArray(data.tags) ? data.tags : []),
    place: place && coercePlace(place),
    image: cover && coerceCover(cover),
  }
}, createEventInputSchema)

export const createdEventSchema = z
  .object({ did: z.string(), rkey: z.string(), uri: z.string() })
  .meta({
    id: 'CreatedEvent',
    example: {
      did: 'did:plc:abc123',
      rkey: '3k2hq7x',
      uri: 'at://did:plc:abc123/community.lexicon.calendar.event/3k2hq7x',
    },
  })

export type CreatedEvent = z.infer<typeof createdEventSchema>

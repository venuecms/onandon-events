import * as z from 'zod'
import { coerceEventFilters, coerceUrlFilters } from './coerce.ts'
import {
  CARD_EVENT_OMITS,
  EVENT_MODES,
  FACET_KINDS,
  LEAN_EVENT_OMITS,
} from './constants.ts'
import { cleanParam, cleanStr, clampLimit, numberParam } from './primitives.ts'
import { coerced, omitMask } from './schema.ts'

export const eventModeSchema = z
  .enum(EVENT_MODES)
  .meta({ id: 'EventMode', example: 'inperson' })

export type { EventMode } from './constants.ts'

// One entry of `community.lexicon.calendar.event#locations` — a union of five
// variants — flattened to the union of their fields. Which variant it was is
// not kept: publishers omit the `$type` too often to rely on it.
//
// Coordinates stay strings: that is how the lexicon publishes them, and
// re-typing them here would make this schema reject records the index holds.
//
// No reader resolves the three identifiers yet. They are parsed anyway because
// ingest is the only moment they exist — one dropped here is gone until the
// network is backfilled again.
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
    // community.lexicon.calendar.event#uri — where a virtual event happens.
    uri: z.string().optional(),
    // community.lexicon.location.fsq#fsq_place_id, a Foursquare OS Places id.
    fsqPlaceId: z.string().optional(),
    // community.lexicon.location.hthree#value, an H3 cell index.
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

// A link inside `description` that the text alone does not carry (VEN-1004).
// VenueCMS flattens its editor's body to plain text and publishes each
// hyperlink as an app.bsky.richtext.facet#link alongside it, so the label
// stays in the prose and the url lives only here — ignore these and half the
// ticket links in the index are invisible.
//
// Byte offsets, not character indices: that is what the facet lexicon
// specifies, and the two differ in any description with a non-ASCII character
// before the link.
export const eventFacetSchema = z
  .object({
    byteStart: z.number().int(),
    byteEnd: z.number().int(),
    uri: z.string(),
  })
  .meta({ id: 'EventFacet' })

export type EventFacet = z.infer<typeof eventFacetSchema>

// Artist from the com.venuecms.event.extras sidecar record. `uri` is a strong
// at:// ref when the artist profile is independently published.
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

// Cover image from the event record's media[] (app.bsky.embed.images#image
// entries, published by venue-platform as a Venue extension to the community
// calendar lexicon). The blob lives on the publisher's PDS, so the CID plus
// the event's DID is enough for a blob CDN to serve it.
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

// Everything the com.venuecms.event.extras sidecar contributes to an event,
// as one unit. The sidecar is written and deleted whole, so "is there
// anything left to keep" has to be one question — asking it of the artists
// alone would delete a venue name whose event lost its lineup (VEN-1027).
export const eventExtrasSchema = z
  .object({
    artists: z.array(eventArtistSchema),
    // The venue that put the event on, which is NOT the publishing repo: a
    // VenueCMS site with no atproto account of its own publishes through the
    // shared venuecms.com identity, so every one of its events resolves to
    // "VenueCMS" and only this names the venue. Also not the event's location
    // — a venue books rooms it does not own, and `locations[]` names the room.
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
    // Absent rather than empty when the record published none, so a payload
    // written before VEN-1004 and one from a publisher that emits no facets
    // read the same way.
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
    // Overlaid from the sidecar at read time, never stored in the payload —
    // the two records arrive in either order (see EventExtras).
    venueName: z.string().optional(),
    source: z.enum(['atproto', 'local']),
  })
  .meta({ id: 'VenueEvent' })

export type VenueEvent = z.infer<typeof venueEventSchema>

// An event without its prose and media, for readers that scan many rows and
// never render those fields (map pins, facet options, starter packs). The
// omitted fields are the bulk of a stored payload, and leaving them out of the
// type makes reading one a compile error rather than a silent undefined.
export const leanEventSchema = venueEventSchema
  .omit(omitMask(LEAN_EVENT_OMITS))
  .meta({ id: 'LeanEvent' })

export type LeanEvent = z.infer<typeof leanEventSchema>

// What an event card draws: the lean fields plus the image. For lists of
// events, where the prose and links are read only on the event's own page.
export const cardEventSchema = venueEventSchema
  .omit(omitMask(CARD_EVENT_OMITS))
  .meta({ id: 'CardEvent' })

export type CardEvent = z.infer<typeof cardEventSchema>

export const eventFiltersSchema = z
  .object({
    q: z.string().optional(),
    location: z.string().optional(),
    mode: z.string().optional(),
    // Any of these: an event carrying one of them matches. Absent rather than
    // empty when nothing is selected (see tagParam).
    tag: z.array(z.string()).optional(),
    artist: z.string().optional(),
    // Numbers, not strings. The router parses each search param with
    // JSON.parse and re-serializes with JSON.stringify, so a value that looks
    // numeric only survives a round trip when it is actually typed as a number
    // — storing these as strings rewrote `?lat=52.5` to `?lat="52.5"` on every
    // navigation (and, before that, dropped them entirely).
    lat: z.number().optional(),
    lng: z.number().optional(),
    radius: z.number().optional(),
    // Display-only: the name of the city the lat/lng were chosen from. The geo
    // filter itself only reads lat/lng, but keeping the name in the URL means
    // the UI can label the active filter without re-deriving it from data.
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

// Where a page starts and how long it is, on its own: the venue page's events
// take these off the query string while the DID comes off the path, so the
// two halves of that request cannot be one schema. Defined once and extended
// by the requests that carry filters or a DID alongside them.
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
    // How many events match the current filters across all pages — on the
    // first (cursor-less) page, which is the only one the UI reads it from.
    // A cursor page counts only from its cursor forward: the streaming walk
    // starts there, and counting what precedes it would re-read the pages
    // already served. Read this with `total`/`modes`, not on its own.
    matched: z.number(),
    // Whether `matched` is that count or a floor under it. Always the count
    // since Postgres became the store (one WHERE clause answers every filter),
    // but it stays on the wire: the UI renders a floor as "N+", and a store
    // that cannot count a filter exactly is the kind of thing that comes back.
    matchedExact: z.boolean(),
    // Summary fields, present on the first (cursor-less) page only — optional
    // so a reader of a cursor page is forced to handle their absence instead
    // of receiving a plausible-looking zero.
    total: z.number().optional(),
    modes: z.array(z.string()).optional(),
  })
  .meta({ id: 'EventsPayload' })

export type EventsPayload = z.infer<typeof eventsPayloadSchema>

export const facetKindSchema = z
  .enum(FACET_KINDS)
  .meta({ id: 'FacetKind', example: 'city' })

export type { FacetKind } from './constants.ts'

// `count` is how many of the scanned events carry the value; cities also carry
// the coordinates the geo filter needs.
export const facetOptionSchema = z
  .object({
    value: z.string(),
    count: z.number(),
    lat: z.number().optional(),
    lng: z.number().optional(),
  })
  .meta({ id: 'FacetOption', example: { value: 'Stockholm', count: 42 } })

export type FacetOption = z.infer<typeof facetOptionSchema>

const DEFAULT_FACET_LIMIT = 20
const MAX_FACET_LIMIT = 50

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

// The same request as a query string carries it. Only the facet kind is
// required: `facetRequest` is the *resolved* shape, where the blank query and
// the clamped limit the coercion supplies are always present, so documenting
// a route with it would publish two required params the server does not need.
export const facetQuerySchema = z
  .object({
    facet: facetKindSchema,
    q: z.string().optional(),
    // Not `.int()`: this is the number the caller sent, and `clampLimit`
    // truncates it. Demanding a whole one here would 400 a `?limit=10.5` that
    // every sibling route rounds and serves.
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

/** The resolved request those params describe — one definition of the bounds. */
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

// String() rather than a type check, as the coercer this replaced did: these
// come off a URL path the router already matched, and a client that sends the
// rkey as a number addresses the record it meant to.
export const eventRefInputSchema = coerced(
  (data) => ({ did: String(data.did), rkey: String(data.rkey) }),
  eventRefSchema,
)

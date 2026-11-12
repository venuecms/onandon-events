export type EventMode = 'inperson' | 'virtual' | 'hybrid'

export type EventLocation = {
  name?: string
  latitude?: string
  longitude?: string
  street?: string
  locality?: string
  region?: string
  country?: string
  postalCode?: string
}

export type EventUri = {
  uri: string
  name?: string
}

// A link inside `description` that the text alone does not carry (VEN-1004).
// VenueCMS flattens its editor's body to plain text and publishes each
// hyperlink as an app.bsky.richtext.facet#link alongside it, so the label
// stays in the prose and the url lives only here — ignore these and half the
// ticket links in the index are invisible.
//
// Byte offsets, not character indices: that is what the facet lexicon
// specifies, and the two differ in any description with a non-ASCII character
// before the link.
export type EventFacet = {
  byteStart: number
  byteEnd: number
  uri: string
}

// Artist from the com.venuecms.event.extras sidecar record. `uri` is a strong
// at:// ref when the artist profile is independently published.
export type EventArtist = {
  name: string
  order: number
  url?: string
  image?: string
  uri?: string
}

// Cover image from the event record's media[] (app.bsky.embed.images#image
// entries, published by venue-platform as a Venue extension to the community
// calendar lexicon). The blob lives on the publisher's PDS, so the CID plus
// the event's DID is enough for a blob CDN to serve it.
export type EventImage = {
  cid: string
  alt?: string
  mimeType?: string
  width?: number
  height?: number
}

// Everything the com.venuecms.event.extras sidecar contributes to an event,
// as one unit. The sidecar is written and deleted whole, so "is there
// anything left to keep" has to be one question — asking it of the artists
// alone would delete a venue name whose event lost its lineup (VEN-1027).
export type EventExtras = {
  artists: EventArtist[]
  // The venue that put the event on, which is NOT the publishing repo: a
  // VenueCMS site with no atproto account of its own publishes through the
  // shared venuecms.com identity, so every one of its events resolves to
  // "VenueCMS" and only this names the venue. Also not the event's location —
  // a venue books rooms it does not own, and `locations[]` names the room.
  venueName?: string
}

export type VenueEvent = {
  uri: string
  cid?: string
  did: string
  rkey: string
  name: string
  description?: string
  // Absent rather than empty when the record published none, so a payload
  // written before VEN-1004 and one from a publisher that emits no facets
  // read the same way.
  descriptionFacets?: EventFacet[]
  createdAt: string
  startsAt?: string
  endsAt?: string
  mode?: EventMode
  status?: string
  locations: EventLocation[]
  uris: EventUri[]
  tags: string[]
  image?: EventImage
  artists?: EventArtist[]
  // Overlaid from the sidecar at read time, never stored in the payload —
  // the two records arrive in either order (see EventExtras).
  venueName?: string
  source: 'atproto' | 'local'
}

// An event without its prose and media, for readers that scan many rows and
// never render those fields (map pins, facet options, starter packs). The
// omitted fields are the bulk of a stored payload, and leaving them out of the
// type makes reading one a compile error rather than a silent undefined.
export const LEAN_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
  'image',
] as const

export type LeanEvent = Omit<VenueEvent, (typeof LEAN_EVENT_OMITS)[number]>

// What an event card draws: the lean fields plus the image. For lists of events,
// where the prose and links are read only on the event's own page.
export const CARD_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
] as const

export type CardEvent = Omit<VenueEvent, (typeof CARD_EVENT_OMITS)[number]>

export type EventFilters = {
  q?: string
  location?: string
  mode?: string
  // Any of these: an event carrying one of them matches. Absent rather than
  // empty when nothing is selected (see tagParam).
  tag?: string[]
  artist?: string
  // Numbers, not strings. The router parses each search param with
  // JSON.parse and re-serializes with JSON.stringify, so a value that looks
  // numeric only survives a round trip when it is actually typed as a number
  // — storing these as strings rewrote `?lat=52.5` to `?lat="52.5"` on every
  // navigation (and, before that, dropped them entirely).
  lat?: number
  lng?: number
  radius?: number
  // Display-only: the name of the city the lat/lng were chosen from. The geo
  // filter itself only reads lat/lng, but keeping the name in the URL means
  // the UI can label the active filter without re-deriving it from data.
  city?: string
}

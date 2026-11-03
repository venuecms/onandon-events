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
  source: 'atproto' | 'local'
}

export type EventFilters = {
  q?: string
  location?: string
  mode?: string
  tag?: string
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

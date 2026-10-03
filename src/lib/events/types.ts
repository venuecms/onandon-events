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
  lat?: string
  lng?: string
  radius?: string
  // Display-only: the name of the city the lat/lng were chosen from. The geo
  // filter itself only reads lat/lng, but keeping the name in the URL means
  // the UI can label the active filter without re-deriving it from data.
  city?: string
}

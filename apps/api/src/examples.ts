import type {
  CardEvent,
  CreateEventInput,
  DiscoveryPrefsPatch,
  FollowInput,
  FollowPackInput,
  ForYouPayload,
  GeocodeRequest,
  LoginInput,
  RsvpInput,
  SaveInput,
  VenueEvent,
  VenueProfilePayload,
} from '@onandon/events-contracts'

// The payloads a consumer meets first, as documents rather than as schemas. A
// schema says a field is an optional string; an example says a `locations[]`
// entry carries coordinates as strings because that is how the lexicon
// publishes them, and that a card event is the same event with its prose
// dropped.
//
// Typed against the contracts, so a schema change that these no longer satisfy
// is a typecheck failure. That they *parse* is openapi.test.ts — the types
// alone would let an optional field hold something the schema refuses.
//
// One venue throughout, with a DID that is visibly not a real repo.

const VENUE_DID = 'did:plc:examplevenue000000000000'
const EVENT_COLLECTION = 'community.lexicon.calendar.event'

// Two entries for one place, which is how a record carries it: the address
// variant and the coordinate variant of the lexicon's location union are
// separate entries, and the coordinate one is deliberately unnamed. A reader
// that takes `locations[0]` as "the address" is the mistake this example
// exists to prevent.
const FYLKINGEN_ADDRESS = {
  name: 'Fylkingen',
  street: 'Torkel Knutssonsgatan 2',
  locality: 'Stockholm',
  postalCode: '118 25',
  country: 'SE',
}

const FYLKINGEN_COORDINATE = { latitude: '59.3157', longitude: '18.0506' }

// Coordinates stay strings: that is how the lexicon publishes them.
const FYLKINGEN_LOCATIONS = [FYLKINGEN_ADDRESS, FYLKINGEN_COORDINATE]

const EVENT_DESCRIPTION =
  'Two sets, no support. Doors 19:00.\n\nTickets at fylkingen.se/tickets'

const TICKETS_LABEL = 'fylkingen.se/tickets'

// Derived, not written down: these are byte offsets and not character
// indices, so an example with them counted by hand is one that teaches the
// wrong rule the first time a description carries a non-ASCII character.
const byteLength = (text: string) => new TextEncoder().encode(text).length
const TICKETS_BYTE_START = byteLength(
  EVENT_DESCRIPTION.slice(0, EVENT_DESCRIPTION.indexOf(TICKETS_LABEL)),
)

export const EVENT_EXAMPLE: VenueEvent = {
  uri: `at://${VENUE_DID}/${EVENT_COLLECTION}/3lbq2xk7mza2k`,
  cid: 'bafyreigexampleevent0000000000000000000000000000000000000000',
  did: VENUE_DID,
  rkey: '3lbq2xk7mza2k',
  name: 'Sote + Hildur',
  description: EVENT_DESCRIPTION,
  descriptionFacets: [
    {
      byteStart: TICKETS_BYTE_START,
      byteEnd: TICKETS_BYTE_START + byteLength(TICKETS_LABEL),
      uri: 'https://fylkingen.se/tickets',
    },
  ],
  createdAt: '2026-10-02T09:14:00.000Z',
  startsAt: '2026-11-28T19:00:00.000Z',
  endsAt: '2026-11-28T23:00:00.000Z',
  mode: 'inperson',
  status: 'scheduled',
  locations: FYLKINGEN_LOCATIONS,
  uris: [{ uri: 'https://fylkingen.se/tickets', name: 'Tickets' }],
  tags: ['drone', 'electroacoustic'],
  image: {
    cid: 'bafkreigexampleblob00000000000000000000000000000000000000000',
    alt: 'A dark stage with two amplifiers',
    mimeType: 'image/jpeg',
    width: 1200,
    height: 800,
  },
  artists: [
    { name: 'Sote', order: 0 },
    { name: 'Hildur', order: 1, url: 'https://example.org/hildur' },
  ],
  // The venue that put the event on, which is not the publishing repo.
  venueName: 'Fylkingen',
  source: 'atproto',
}

/**
 * Publishing that event, as the viewer would send it.
 *
 * Far smaller than what comes back: the record's identity, its facets and its
 * media are all derived or uploaded elsewhere, and `location` is one line of
 * free text rather than a structured address.
 */
export const CREATE_EVENT_EXAMPLE: CreateEventInput = {
  name: 'Sote + Hildur',
  description: 'Two sets, no support. Doors 19:00.',
  location: 'Fylkingen, Stockholm',
  startsAt: '2026-11-28T19:00:00.000Z',
  endsAt: '2026-11-28T23:00:00.000Z',
  tags: ['drone', 'electroacoustic'],
}

// The small write bodies. These carry more weight than an example usually
// does: a body's schema publishes as `{}` (see apps/api/README.md), so until
// that is fixed the example is the only thing telling a caller what to send.

export const SAVE_EXAMPLE: SaveInput = {
  did: VENUE_DID,
  rkey: '3lbq2xk7mza2k',
  saved: true,
}

export const FOLLOW_EXAMPLE: FollowInput = { did: VENUE_DID, following: true }

export const RSVP_EXAMPLE: RsvpInput = {
  did: VENUE_DID,
  rkey: '3lbq2xk7mza2k',
  status: 'going',
}

// Flat, not the nested `presence` the parsed claim comes out as: the coercer
// reads `name`/`description`/`url` off the top level, so the output shape is
// not what a caller sends. Typed as the coercer's input for that reason —
// `ClaimInput` here would be the shape the route refuses.
export const CLAIM_EXAMPLE = {
  did: VENUE_DID,
  name: 'Fylkingen',
  description: 'Member-run venue for experimental music and intermedia art.',
  url: 'https://fylkingen.se',
}

export const LOGIN_EXAMPLE: LoginInput = {
  handle: 'fylkingen.example',
  returnTo: '/saved',
}

export const GEOCODE_EXAMPLE: GeocodeRequest = {
  query: 'Torkel Knutssonsgatan 2, Stockholm',
}

export const PREFS_EXAMPLE: DiscoveryPrefsPatch = {
  region: { city: 'Stockholm', lat: 59.3157, lng: 18.0506 },
  interests: ['drone', 'improv'],
}

export const FOLLOW_PACK_EXAMPLE: FollowPackInput = { dids: [VENUE_DID] }

/** The same event as a feed row: no prose, no facets, no links. */
const EVENT_CARD_EXAMPLE: CardEvent = {
  uri: EVENT_EXAMPLE.uri,
  cid: EVENT_EXAMPLE.cid,
  did: EVENT_EXAMPLE.did,
  rkey: EVENT_EXAMPLE.rkey,
  name: EVENT_EXAMPLE.name,
  createdAt: EVENT_EXAMPLE.createdAt,
  startsAt: EVENT_EXAMPLE.startsAt,
  endsAt: EVENT_EXAMPLE.endsAt,
  mode: EVENT_EXAMPLE.mode,
  status: EVENT_EXAMPLE.status,
  locations: EVENT_EXAMPLE.locations,
  tags: EVENT_EXAMPLE.tags,
  image: EVENT_EXAMPLE.image,
  artists: EVENT_EXAMPLE.artists,
  venueName: EVENT_EXAMPLE.venueName,
  source: EVENT_EXAMPLE.source,
}

export const VENUE_EXAMPLE: VenueProfilePayload = {
  did: VENUE_DID,
  known: true,
  profile: {
    handle: 'fylkingen.example',
    displayName: 'Fylkingen',
    avatar: 'https://cdn.example/avatar/fylkingen.jpg',
    description: 'Member-run venue for experimental music and intermedia art.',
  },
  presence: {
    name: 'Fylkingen',
    description: 'Member-run venue for experimental music and intermedia art.',
    url: 'https://fylkingen.se',
  },
  eventVenueName: 'Fylkingen',
  eventVenueSite: 'https://fylkingen.se',
  eventVenueAddress: FYLKINGEN_ADDRESS,
}

export const FOR_YOU_EXAMPLE: ForYouPayload = {
  feed: {
    signedIn: true,
    friendsDegraded: false,
    did: 'did:plc:exampleviewer00000000000000',
    items: [
      { event: EVENT_CARD_EXAMPLE, reasons: ['following', 'friends'] },
      {
        event: {
          ...EVENT_CARD_EXAMPLE,
          uri: `at://${VENUE_DID}/${EVENT_COLLECTION}/3lbq9ppk4ta2k`,
          rkey: '3lbq9ppk4ta2k',
          name: 'Tape night',
          startsAt: '2026-12-05T20:00:00.000Z',
          endsAt: undefined,
          tags: ['tape', 'improv'],
          artists: undefined,
          image: undefined,
        },
        reasons: ['saved'],
      },
    ],
    followedDids: [VENUE_DID],
    claimedVenues: [{ did: VENUE_DID, name: 'Fylkingen' }],
    degraded: false,
  },
  activity: {
    signedIn: true,
    items: [
      {
        // The card's newest entry, which is what orders it. Who did what is
        // `lines` — a card for one event collapses everyone onto it.
        entry: {
          kind: 'going',
          uri: `at://did:plc:examplefriend0000000000000/community.lexicon.calendar.rsvp/3lbqa1r8xyz2k`,
          at: '2026-11-18T12:04:00.000Z',
          actor: 'did:plc:examplefriend0000000000000',
        },
        event: EVENT_CARD_EXAMPLE,
        lines: [
          {
            kind: 'going',
            actors: [
              {
                did: 'did:plc:examplefriend0000000000000',
                profile: {
                  handle: 'friend.example',
                  displayName: 'Ada',
                  avatar: 'https://cdn.example/avatar/ada.jpg',
                },
              },
            ],
            // How many people the line is about, which is not actors.length:
            // only a few profiles per card are ever resolved.
            total: 44,
          },
        ],
      },
    ],
    degraded: false,
  },
  modes: ['inperson', 'hybrid'],
  topics: ['drone', 'improv', 'tape'],
}

import { createTransport } from './http.ts'
import type { ApiClientOptions, RequestOptions } from './http.ts'
import type {
  AccountRef,
  VenuePresence,
  ActivityPayload,
  CreateEventInput,
  CreatedEvent,
  DiscoveryPrefsPatch,
  EarlierFeedPayload,
  EarlierInput,
  EventFilters,
  EventRef,
  EventsPayload,
  EventsRequest,
  FacetOption,
  FacetQuery,
  FeedPayload,
  FollowInput,
  FollowPackInput,
  FollowSuggestionsData,
  ForYouPayload,
  GeocodeRequest,
  GeocodeResult,
  LoginInput,
  MapEventsPayload,
  OnboardingCatalog,
  OnboardingViewer,
  PageRequest,
  SavedPayload,
  SaveInput,
  SavedRegion,
  SessionUser,
  StartLoginResult,
  VenueEvent,
  VenueEventsPayload,
  VenueLabelPayload,
  VenueNewsPayload,
  VenuePageViewer,
  VenueClaimResult,
  VenueProfilePayload,
  VenueRef,
  ViewerEventState,
  ViewerRsvpSelection,
  RsvpInput,
} from '@onandon/events-contracts'

// The API as a set of functions. Grouped by the surface's own tags rather than
// by what apps/web happens to call them from, so this reads as the service's
// shape and a second front end finds what it needs where the OpenAPI document
// says it is.
//
// Every path is written out. A builder would be shorter and would stop the
// types from naming the routes: a wrong path has to be a compile error
// somewhere, and here it is a visible string next to the method that owns it.

/** Where a page of a venue's events starts, on top of the DID in the path. */
export type VenueEventsPage = VenueRef & PageRequest

/**
 * A claim as the wire carries it: the presence fields flat beside the DID.
 *
 * Not `ClaimInput`, which is what the handler receives after coercion — that
 * shape nests the fields under `presence`, and a request built in it would be
 * read as a claim with no name, no about and no link at all.
 */
export type ClaimRequest = VenueRef & VenuePresence

/**
 * One path segment, with a DID still readable as one.
 *
 * `encodeURIComponent` escapes the colons in `did:plc:abc`, which is legal and
 * matches the same route — but it means a CDN key, a log line and the examples
 * in the OpenAPI document all spell the same URL three ways. A colon is a
 * permitted path character, so it is put back; everything else stays escaped.
 */
function segment(value: string): string {
  return encodeURIComponent(value).replaceAll('%3A', ':')
}

function encodeRef(ref: EventRef): string {
  return `${segment(ref.did)}/${segment(ref.rkey)}`
}

export function createApiClient(options: ApiClientOptions) {
  const http = createTransport(options)

  return {
    events: {
      /** One page of the index feed. */
      feed: (request: EventsRequest, init?: RequestOptions) =>
        http.get<EventsPayload>('/v1/events', request, init),
      /** Type-ahead options for a filter picker. */
      facets: (query: FacetQuery, init?: RequestOptions) =>
        http.get<Array<FacetOption>>('/v1/events/facets', query, init),
      /** One event. 404 when the index has nothing at that DID and rkey. */
      get: (ref: EventRef, init?: RequestOptions) =>
        http.get<VenueEvent>(`/v1/events/${encodeRef(ref)}`, undefined, init),
      /** Publish an event to the viewer's own repo. */
      create: (input: CreateEventInput, init?: RequestOptions) =>
        http.post<CreatedEvent>('/v1/events', input, init),
      /** Take the viewer's own event off the network. */
      remove: (ref: EventRef, init?: RequestOptions) =>
        http.send('DELETE', `/v1/events/${encodeRef(ref)}`, undefined, init),
      /** Everything on an event page that belongs to the viewer. */
      viewerState: (ref: EventRef, init?: RequestOptions) =>
        http.get<ViewerEventState>(
          `/v1/events/${encodeRef(ref)}/viewer-state`,
          undefined,
          init,
        ),
      /** Resolve an address to coordinates. Signed in: it spends a quota. */
      geocode: (request: GeocodeRequest, init?: RequestOptions) =>
        http.post<GeocodeResult>('/v1/geocode', request, init),
    },

    venues: {
      profile: (ref: VenueRef, init?: RequestOptions) =>
        http.get<VenueProfilePayload>(
          `/v1/venues/${segment(ref.did)}`,
          undefined,
          init,
        ),
      events: ({ did, ...page }: VenueEventsPage, init?: RequestOptions) =>
        http.get<VenueEventsPayload>(
          `/v1/venues/${segment(did)}/events`,
          page,
          init,
        ),
      news: (ref: VenueRef, init?: RequestOptions) =>
        http.get<VenueNewsPayload>(
          `/v1/venues/${segment(ref.did)}/news`,
          undefined,
          init,
        ),
      label: (ref: VenueRef, init?: RequestOptions) =>
        http.get<VenueLabelPayload>(
          `/v1/venues/${segment(ref.did)}/label`,
          undefined,
          init,
        ),
      viewer: (ref: VenueRef, init?: RequestOptions) =>
        http.get<VenuePageViewer>(
          `/v1/venues/${segment(ref.did)}/viewer`,
          undefined,
          init,
        ),
      // The DID is in the path and in the body, and the service rejects a
      // request where they disagree — so the path is taken from the claim
      // rather than passed separately, and they cannot.
      claim: (claim: ClaimRequest, init?: RequestOptions) =>
        http.post<VenueClaimResult>(
          `/v1/venues/${segment(claim.did)}/claim`,
          claim,
          init,
        ),
    },

    curation: {
      save: (input: SaveInput, init?: RequestOptions) =>
        http.post<{ saved: boolean }>('/v1/saves', input, init),
      follow: (input: FollowInput, init?: RequestOptions) =>
        http.post<{ following: boolean }>('/v1/follows', input, init),
      saved: (init?: RequestOptions) =>
        http.get<SavedPayload>('/v1/saved', undefined, init),
      forYou: (init?: RequestOptions) =>
        http.get<ForYouPayload>('/v1/feed/for-you', undefined, init),
      earlier: (input: EarlierInput, init?: RequestOptions) =>
        http.get<EarlierFeedPayload>('/v1/feed/for-you/earlier', input, init),
      filtered: (filters: EventFilters, init?: RequestOptions) =>
        http.get<FeedPayload>('/v1/feed/for-you/filtered', filters, init),
    },

    activity: {
      viewer: (init?: RequestOptions) =>
        http.get<ActivityPayload>('/v1/activity', undefined, init),
      account: (ref: AccountRef, init?: RequestOptions) =>
        http.get<ActivityPayload>(
          `/v1/accounts/${segment(ref.did)}/activity`,
          undefined,
          init,
        ),
    },

    rsvp: {
      submit: (input: RsvpInput, init?: RequestOptions) =>
        http.post<ViewerRsvpSelection>('/v1/rsvps', input, init),
    },

    map: {
      events: (filters: EventFilters, init?: RequestOptions) =>
        http.get<MapEventsPayload>('/v1/map/events', filters, init),
      followed: (filters: EventFilters, init?: RequestOptions) =>
        http.get<MapEventsPayload>('/v1/map/events/followed', filters, init),
    },

    onboarding: {
      /** The public, shared half of the welcome screen. */
      catalog: (init?: RequestOptions) =>
        http.get<OnboardingCatalog>('/v1/onboarding', undefined, init),
      /** Who is asking: their follows and the picks on their account. */
      viewer: (init?: RequestOptions) =>
        http.get<OnboardingViewer>('/v1/onboarding/viewer', undefined, init),
      // Flat coordinates, not the region object: a query string has no
      // encoding for a nested object that an OpenAPI parameter also agrees on,
      // and the rail reads nothing but the point.
      followSuggestions: (region: SavedRegion | null, init?: RequestOptions) =>
        http.get<FollowSuggestionsData>(
          '/v1/onboarding/follow-suggestions',
          { lat: region?.lat, lng: region?.lng },
          init,
        ),
      prefs: (patch: DiscoveryPrefsPatch, init?: RequestOptions) =>
        http.send('POST', '/v1/onboarding/prefs', patch, init),
      followPack: (input: FollowPackInput, init?: RequestOptions) =>
        http.post<{ followedDids: Array<string> }>(
          '/v1/onboarding/follow-pack',
          input,
          init,
        ),
    },

    auth: {
      /** Start the atproto OAuth flow; the answer is where to navigate. */
      login: (input: LoginInput, init?: RequestOptions) =>
        http.post<StartLoginResult>('/v1/auth/login', input, init),
      logout: (init?: RequestOptions) =>
        http.send('POST', '/v1/auth/logout', undefined, init),
      /**
       * Whether the viewer holds a *working* grant, which is not what
       * `viewer()` answers: that one is the cheap cookie read and can lag a
       * grant that has just died. The login page gates on this one, or a dead
       * cookie would redirect the viewer away from the page that repairs it.
       */
      session: (init?: RequestOptions) =>
        http.get<{ active: boolean }>('/v1/auth/session', undefined, init),
      viewer: (init?: RequestOptions) =>
        http.get<SessionUser | null>('/v1/viewer', undefined, init),
      // A plain string, not the locale union: which languages exist is
      // apps/web's catalog to say, and it already narrows this answer through
      // its own `isLocale` before rendering anything in it.
      locale: (init?: RequestOptions) =>
        http.get<{ locale: string }>('/v1/viewer/locale', undefined, init),
    },
  }
}

export type ApiClient = ReturnType<typeof createApiClient>

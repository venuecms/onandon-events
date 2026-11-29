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

// Every path is written out so a wrong one is a visible string, not hidden in a builder.

export type VenueEventsPage = VenueRef & PageRequest

/** The wire shape, presence fields flat beside the DID; not `ClaimInput`, which nests them under `presence`. */
export type ClaimRequest = VenueRef & VenuePresence

/** Escapes a path segment but keeps a DID's colons, so one URL has one spelling. */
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
      feed: (request: EventsRequest, init?: RequestOptions) =>
        http.get<EventsPayload>('/v1/events', request, init),
      facets: (query: FacetQuery, init?: RequestOptions) =>
        http.get<Array<FacetOption>>('/v1/events/facets', query, init),
      get: (ref: EventRef, init?: RequestOptions) =>
        http.get<VenueEvent>(`/v1/events/${encodeRef(ref)}`, undefined, init),
      create: (input: CreateEventInput, init?: RequestOptions) =>
        http.post<CreatedEvent>('/v1/events', input, init),
      remove: (ref: EventRef, init?: RequestOptions) =>
        http.send('DELETE', `/v1/events/${encodeRef(ref)}`, undefined, init),
      viewerState: (ref: EventRef, init?: RequestOptions) =>
        http.get<ViewerEventState>(
          `/v1/events/${encodeRef(ref)}/viewer-state`,
          undefined,
          init,
        ),
      /** Signed in, this spends a quota. */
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
      // The service rejects a path DID that disagrees with the body, so the path comes from the claim.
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
      catalog: (init?: RequestOptions) =>
        http.get<OnboardingCatalog>('/v1/onboarding', undefined, init),
      viewer: (init?: RequestOptions) =>
        http.get<OnboardingViewer>('/v1/onboarding/viewer', undefined, init),
      // Flat coordinates: a query string has no agreed encoding for a nested object.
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
      login: (input: LoginInput, init?: RequestOptions) =>
        http.post<StartLoginResult>('/v1/auth/login', input, init),
      logout: (init?: RequestOptions) =>
        http.send('POST', '/v1/auth/logout', undefined, init),
      /** Whether the grant works, unlike `viewer()`'s cookie read, which can lag a dead grant. */
      session: (init?: RequestOptions) =>
        http.get<{ active: boolean }>('/v1/auth/session', undefined, init),
      viewer: (init?: RequestOptions) =>
        http.get<SessionUser | null>('/v1/viewer', undefined, init),
      // A plain string: apps/web narrows it with its own `isLocale`.
      locale: (init?: RequestOptions) =>
        http.get<{ locale: string }>('/v1/viewer/locale', undefined, init),
    },
  }
}

export type ApiClient = ReturnType<typeof createApiClient>

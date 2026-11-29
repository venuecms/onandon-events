import { api } from '#/lib/api/client'
import type {
  ClaimRequest,
  RequestOptions,
  VenueEventsPage,
} from '@onandon/events-api-client'
import type {
  VenueClaimResult,
  VenueEventsPayload,
  VenueLabelPayload,
  VenueNewsPayload,
  VenuePageViewer,
  VenueProfilePayload,
  VenueRef,
} from './types'

// A venue page is four reads, not one. The three public ones are the same
// bytes for every viewer and share cache entries across them; the viewer half
// is session-scoped and must never reach a shared cache — that split is why
// they are separate endpoints (VEN-862), and apps/api's cache policy enforces
// it.

export function fetchVenueProfile(
  ref: VenueRef,
  options?: RequestOptions,
): Promise<VenueProfilePayload> {
  return api().venues.profile(ref, options)
}

export function fetchVenueEvents(
  page: VenueEventsPage,
  options?: RequestOptions,
): Promise<VenueEventsPayload> {
  return api().venues.events(page, options)
}

export function fetchVenueNews(
  ref: VenueRef,
  options?: RequestOptions,
): Promise<VenueNewsPayload> {
  return api().venues.news(ref, options)
}

export function fetchVenueLabel(
  ref: VenueRef,
  options?: RequestOptions,
): Promise<VenueLabelPayload> {
  return api().venues.label(ref, options)
}

export function fetchVenueViewer(
  ref: VenueRef,
  options?: RequestOptions,
): Promise<VenuePageViewer> {
  return api().venues.viewer(ref, options)
}

// The presence fields travel flat beside the DID, which is the shape the
// service coerces into a claim — see ClaimRequest.
export function submitVenueClaim(
  claim: ClaimRequest,
): Promise<VenueClaimResult> {
  return api().venues.claim(claim)
}

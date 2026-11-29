import { isApiError, isStatedByApi } from '@onandon/events-api-client'
import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type {
  CreateEventInput,
  CreatedEvent,
  EventRef,
  EventsPayload,
  EventsRequest,
  FacetOption,
  FacetQuery,
  GeocodeRequest,
  GeocodedPlace,
} from '@onandon/events-contracts'
import type { VenueEvent } from './types'

export function fetchEvents(
  request: EventsRequest,
  options?: RequestOptions,
): Promise<EventsPayload> {
  return api().events.feed(request, options)
}

export function fetchFacetOptions(
  query: FacetQuery,
  options?: RequestOptions,
): Promise<Array<FacetOption>> {
  return api().events.facets(query, options)
}

/** Null when the index has no event at that ref; every other status still throws. */
export async function fetchEvent(
  ref: EventRef,
  options?: RequestOptions,
): Promise<VenueEvent | null> {
  try {
    return await api().events.get(ref, options)
  } catch (error) {
    // Only a 404 the service stated: one from a missing rewrite or edge rule must not read as "gone".
    if (isApiError(error, 404) && isStatedByApi(error)) return null
    throw error
  }
}

/** A 422 is a value so the dialog can say it in the viewer's language; anything else throws. */
export type ComposeOutcome =
  { ok: true; event: CreatedEvent } | { ok: false; reason: 'unlistable' }

export async function createEvent(
  input: CreateEventInput,
): Promise<ComposeOutcome> {
  try {
    return { ok: true, event: await api().events.create(input) }
  } catch (error) {
    // A 400 is a schema bug in this client and stays a throw.
    if (isApiError(error, 422)) return { ok: false, reason: 'unlistable' }
    throw error
  }
}

/** Every refusal throws: the menu only renders on a card the viewer owns. */
export function deleteEvent(ref: EventRef): Promise<void> {
  return api().events.remove(ref)
}

/** An empty `places` means nowhere by that name, which is not a failure. */
export type PlaceLookup =
  | { ok: true; places: Array<GeocodedPlace> }
  | { ok: false; reason: 'unavailable' }

export async function lookupPlaces(
  request: GeocodeRequest,
): Promise<PlaceLookup> {
  try {
    return { ok: true, places: (await api().events.geocode(request)).places }
  } catch (error) {
    if (isApiError(error, 429) || isApiError(error, 502)) {
      return { ok: false, reason: 'unavailable' }
    }
    throw error
  }
}

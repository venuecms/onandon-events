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

// The event reads and writes as this app asks for them. Thin on purpose: what
// each endpoint means lives in apps/api and @onandon/events-core, and what is here is
// only the two places an HTTP answer is not the answer a component wants — a
// 404 that is a value, and a refusal the viewer can act on.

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

/**
 * One event, or null when the index has none at that ref.
 *
 * The 404 is translated back into a value because the caller is a query whose
 * consumer renders a not-found page from it — see eventDetailQuery, which
 * turns the null into its own error so the miss is not cached as a successful
 * answer. Every other status still throws.
 */
export async function fetchEvent(
  ref: EventRef,
  options?: RequestOptions,
): Promise<VenueEvent | null> {
  try {
    return await api().events.get(ref, options)
  } catch (error) {
    // Stated by the service, not merely a 404: an HTML 404 from in front of it
    // — a missing `/v1` rewrite, an edge rule — would otherwise make every
    // event page report the event as gone rather than the read as failed.
    if (isApiError(error, 404) && isStatedByApi(error)) return null
    throw error
  }
}

/**
 * What the compose dialog gets back. A refusal the viewer can act on is a
 * value rather than a throw: the API answers one English sentence as a 422's
 * detail, but this caller has to say it in the viewer's own language — so what
 * crosses is the reason, and the dialog holds the copy. Anything else is still
 * a throw, and still reads as "try again".
 */
export type ComposeOutcome =
  { ok: true; event: CreatedEvent } | { ok: false; reason: 'unlistable' }

export async function createEvent(
  input: CreateEventInput,
): Promise<ComposeOutcome> {
  try {
    return { ok: true, event: await api().events.create(input) }
  } catch (error) {
    // 422, not 400: the body parsed and the index still will not carry what it
    // says. A schema failure is a bug in this client and stays a throw.
    if (isApiError(error, 422)) return { ok: false, reason: 'unlistable' }
    throw error
  }
}

/**
 * The card menu's delete (VEN-1145).
 *
 * Every refusal is a throw: the menu is drawn only on a card the viewer owns,
 * so signed-out or not-the-owner is not a state the UI can reach by itself,
 * and there is nothing for a viewer to do about either beyond what "could not
 * be deleted" already says.
 */
export function deleteEvent(ref: EventRef): Promise<void> {
  return api().events.remove(ref)
}

/**
 * What the compose dialog's address lookup gets back. An empty `places` is the
 * provider knowing nowhere by that name, which is not a failure; a provider it
 * could not reach is, and the dialog says something different about each.
 */
export type PlaceLookup =
  | { ok: true; places: Array<GeocodedPlace> }
  | { ok: false; reason: 'unavailable' }

export async function lookupPlaces(
  request: GeocodeRequest,
): Promise<PlaceLookup> {
  try {
    return { ok: true, places: (await api().events.geocode(request)).places }
  } catch (error) {
    // Our own rate gate (429) and a provider that could not be reached (502)
    // are one sentence to a viewer: the lookup is not available this second,
    // and the event publishes without it. The API tells them apart because an
    // HTTP client can act on the difference.
    if (isApiError(error, 429) || isApiError(error, 502)) {
      return { ok: false, reason: 'unavailable' }
    }
    throw error
  }
}

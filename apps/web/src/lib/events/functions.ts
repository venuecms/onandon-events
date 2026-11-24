import { createServerFn } from '@tanstack/react-start'
import {
  createEventInputInputSchema,
  eventsRequestInputSchema,
  facetRequestInputSchema,
  geocodeRequestInputSchema,
} from '@onandon/events-contracts'
import { cache } from '@onandon/events-core/cache'
import { cachePublicly } from '#/lib/http/public-cache'
import { createEvent as publishEvent } from '@onandon/events-core/events/create'
import { deleteOwnEvent } from '@onandon/events-core/events/delete'
import {
  GeocodeBusyError,
  GeocodeUnavailableError,
  SignInRequiredError,
  UnlistableEventError,
} from '@onandon/events-core/errors'
import { geocodePlaces } from '@onandon/events-core/geo/geocode'
import { loadFacetOptions } from '@onandon/events-core/events/facets'
import { ensureFresh } from '@onandon/events-core/events/jetstream'
import { lookupEvent, toEventRef } from '@onandon/events-core/events/lookup'
import { normalizePageRequest } from './page'
import { countEvents, loadFeedPage } from '@onandon/events-core/events/store'
import { getAppSessionUser, getSession } from '#/lib/auth/session'
import type {
  CreateEventInput,
  CreatedEvent,
  EventsPayload,
  FacetOption,
  GeocodeRequest,
  GeocodedPlace,
} from '@onandon/events-contracts'
import type { VenueEvent } from './types'

export type { EventsPayload } from '@onandon/events-contracts'

export const fetchEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventsRequestInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<EventsPayload> => {
    const { cursor: rawCursor, limit: rawLimit, ...filters } = data
    const { resume, cursor, limit } = normalizePageRequest({
      cursor: rawCursor,
      limit: rawLimit,
    })
    // One clock for the whole scroll session: the first page pins Date.now()
    // into the cursor, and every later page sorts, buckets, and slices under
    // that same frozen clock. That keeps the page sequence mutually
    // consistent — an event whose start time passes mid-session can't flip
    // buckets between pages and duplicate or get skipped.
    const now = resume?.nowMs ?? Date.now()
    const page = await cache({
      type: 'feedPage',
      params: [filters, cursor, limit],
      // Only first pages reach redis. Later pages have a key per scroll position
      // and clock, so they stop at memory and the CDN. An empty answer may be a
      // cold store, for the reason below.
      remote: !cursor,
      keep: ({ total, events }) => total > 0 || events.length > 0,
      fetch: async () => {
        // Freshness is checked once, before the page: a cold store is one
        // ingestion may fill seconds from now.
        await ensureFresh()
        // One path. Every filter is a WHERE clause the planner answers
        // exactly, so the page reads only the rows it returns and `matched` is
        // a count, never a floor. The scan fallback this used to carry existed
        // for a redis index that could be mid-backfill — it went with the
        // keyspace (VEN-980).
        return loadFeedPage(filters, { cursor, limit }, now)
      },
    })
    // An empty store is not an answer worth keeping: on a fresh deploy
    // ingestion may be seconds away (ensureFresh stands down while the cron
    // holds the lease), and pinning "0 events" at the edge would outlast it
    // by the whole window. A merely empty *result* — filters that match
    // nothing against a populated store — is a real answer and caches.
    //
    // `total` only proves population on first pages: the summary count is
    // skipped on cursor pages (total 0 by construction), so a cursor page
    // caches on its own events and probes the count only when it is empty.
    // The probe only decides cacheability — its failure must not reject a
    // page the store already answered. Unprobed reads as unpopulated: the
    // response still serves, it just isn't pinned at the edge.
    if (
      page.total > 0 ||
      page.events.length > 0 ||
      (cursor && (await countEvents().catch(() => 0)) > 0)
    ) {
      cachePublicly()
    }
    if (cursor) {
      return {
        events: page.events,
        nextCursor: page.nextCursor,
        matched: page.matched,
        matchedExact: page.matchedExact,
      }
    }
    return {
      events: page.events,
      nextCursor: page.nextCursor,
      matched: page.matched,
      matchedExact: page.matchedExact,
      total: page.total,
      modes: page.modes,
    }
  })

// Type-ahead lookup for the searchable filter pickers. Unlike the feed's
// facets this is independent of the current filter state: candidates come
// straight from the store (the tsquery when a query is typed, a bounded
// browse slice otherwise), bounded at both the scan and the response.
//
// The header's CityFilter is the only caller left since VEN-1081 took the tag
// and artist pickers off the filter bar, so in practice `facet` is always
// 'city'. FACET_KINDS still admits the other three because collectFacetOptions
// is shared with onboarding, which asks it for tags and locations directly —
// narrowing what this endpoint accepts is a separate decision about the API
// surface, not a consequence of dropping the pickers.
export const fetchFacetOptions = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    facetRequestInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<FacetOption[]> => {
    const options = await loadFacetOptions(data)
    // No options means either a cold store or a query that matches nothing,
    // and this endpoint cannot tell them apart — the type-ahead's candidate
    // set is capped, so an empty result is not evidence the store is empty.
    // Caching it would pin dead filter pickers at the edge, so it stays
    // dynamic.
    if (options.length > 0) cachePublicly()
    return options
  })

export const fetchEvent = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<VenueEvent | null> => {
    const event = await cache({
      type: 'event',
      params: [data.did, data.rkey],
      fetch: () => lookupEvent(data.did, data.rkey),
    })
    // A miss stays dynamic: an event that lands moments later must not be
    // answered 404 from the edge for the rest of the window.
    if (event) cachePublicly()
    return event
  })

/**
 * What the compose dialog gets back. A refusal the viewer can act on is a
 * value rather than a throw: core raises one English sentence and apps/api
 * answers it as a 422's detail, but this caller has to say it in the viewer's
 * own language — so what crosses is the reason, and the dialog holds the copy.
 * Anything else is still a throw, and still reads as "try again".
 */
export type ComposeOutcome =
  { ok: true; event: CreatedEvent } | { ok: false; reason: 'unlistable' }

// The compose dialog's write. Never cached — it writes the viewer's own repo,
// and the reads around it are the ones that carry a policy.
export const createEvent = createServerFn({ method: 'POST' })
  .validator((data: CreateEventInput) =>
    createEventInputInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ComposeOutcome> => {
    try {
      return { ok: true, event: await publishEvent(getSession, data) }
    } catch (error) {
      if (error instanceof UnlistableEventError) {
        return { ok: false, reason: 'unlistable' }
      }
      throw error
    }
  })

/**
 * The card menu's delete (VEN-1145). Never cached, like the compose it undoes.
 *
 * Every refusal is a throw: the menu is drawn only on a card the viewer owns,
 * so a signed-out or not-the-owner answer is not a state the UI can get into
 * by itself, and there is nothing for a viewer to do about either beyond what
 * "could not be deleted" already says.
 */
export const deleteEvent = createServerFn({ method: 'POST' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<{ ok: true }> => {
    await deleteOwnEvent(getSession, data)
    return { ok: true }
  })

/**
 * What the compose dialog's address lookup gets back. An empty `places` is the
 * provider knowing nowhere by that name, which is not a failure; a provider it
 * could not reach is, and the dialog says something different about each.
 */
export type PlaceLookup =
  { ok: true; places: GeocodedPlace[] } | { ok: false; reason: 'unavailable' }

/**
 * Turn the address the viewer typed into coordinates (VEN-1143).
 *
 * Signed in only, like the compose it serves. This endpoint spends a
 * third-party geocoder's quota — a free one by default — and leaving it open
 * would let anyone spend it from our address until the provider blocks the
 * deployment. The answers themselves are public, which is why the read-through
 * cache in core is allowed to share them.
 *
 * POST for a read, deliberately: a GET server fn is a URL a CDN may answer,
 * and this one must reach the handler that checks the session.
 *
 * Gated on the cookie's own account rather than on a restored OAuth session:
 * the lookup writes nothing and is not about the viewer, so the one KV read is
 * the whole question — where `getSession` would restore the grant and may
 * refresh a token under its lock to answer it.
 */
export const lookupPlaces = createServerFn({ method: 'POST' })
  .validator((data: GeocodeRequest) => geocodeRequestInputSchema.parse(data))
  .handler(async ({ data }): Promise<PlaceLookup> => {
    if (!(await getAppSessionUser())) {
      throw new SignInRequiredError('Sign in to look up an address')
    }
    try {
      return { ok: true, places: (await geocodePlaces(data.query)).places }
    } catch (error) {
      // The gate's refusal and a provider that could not be reached are one
      // sentence to a viewer: the lookup is not available this second, and the
      // event publishes without it. apps/api tells them apart because an HTTP
      // client can act on the difference (429 against 502).
      if (
        error instanceof GeocodeUnavailableError ||
        error instanceof GeocodeBusyError
      ) {
        return { ok: false, reason: 'unavailable' }
      }
      throw error
    }
  })

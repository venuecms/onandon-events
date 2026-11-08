import { createServerFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { cache } from '#/lib/cache'
import { cachePublicly } from '#/lib/http/public-cache'
import { cleanParam, numberParam } from '#/lib/search'
import { cityOptionsForQuery, defaultCityOptions } from './cities'
import { FACET_KINDS, collectFacetOptions, toEventFilters } from './filter'
import { ensureFresh } from './jetstream'
import { LOCATION_COOKIE, parseStoredLocation } from './location-selection'
import { lookupEvent, toEventRef } from './lookup'
import { clampLimit, normalizePageRequest } from './page'
import { countEvents, facetCandidateEvents, loadFeedPage } from './store'
import type { FacetKind, FacetOption } from './filter'
import type { LocationSelection } from './location-selection'
import type { CardEvent, EventFilters, VenueEvent } from './types'

type EventsRequest = EventFilters & {
  cursor?: string
  limit?: number
}

export type EventsPayload = {
  events: CardEvent[]
  nextCursor: string | null
  // How many events match the current filters across all pages — on the
  // first (cursor-less) page, which is the only one the UI reads it from.
  // A cursor page counts only from its cursor forward: the streaming walk
  // starts there, and counting what precedes it would re-read the pages
  // already served. Read this with `total`/`modes`, not on its own.
  matched: number
  // Whether `matched` is that count or a floor under it. Always the count
  // since Postgres became the store (one WHERE clause answers every filter),
  // but it stays on the wire: the UI renders a floor as "N+", and a store
  // that cannot count a filter exactly is the kind of thing that comes back.
  matchedExact: boolean
  // Summary fields, present on the first (cursor-less) page only — optional
  // so a reader of a cursor page is forced to handle their absence instead
  // of receiving a plausible-looking zero.
  total?: number
  modes?: string[]
}

function toEventsRequest(data: Record<string, unknown>): EventsRequest {
  return {
    ...toEventFilters(data),
    cursor: cleanParam(data.cursor),
    limit: numberParam(data.limit),
  }
}

export const fetchEvents = createServerFn({ method: 'GET' })
  .validator(toEventsRequest)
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

// Candidate events scanned per facet lookup, and the option bounds. The scan
// cap bounds what one keystroke reads; the limit bounds the response.
const FACET_SCAN_CAP = 1000
const DEFAULT_FACET_LIMIT = 20
const MAX_FACET_LIMIT = 50

type FacetRequest = {
  facet: FacetKind
  q: string
  limit: number
}

function toFacetRequest(data: Record<string, unknown>): FacetRequest {
  const facet = data.facet
  if (typeof facet !== 'string' || !FACET_KINDS.includes(facet as FacetKind)) {
    throw new Error(`Unknown facet: ${String(facet)}`)
  }
  return {
    facet: facet as FacetKind,
    q: typeof data.q === 'string' ? data.q.trim() : '',
    limit: clampLimit(
      numberParam(data.limit),
      DEFAULT_FACET_LIMIT,
      MAX_FACET_LIMIT,
    ),
  }
}

// Type-ahead lookup for the searchable filter pickers. Unlike the feed's
// facets this is independent of the current filter state: candidates come
// straight from the store (the tsquery when a query is typed, a bounded
// browse slice otherwise), bounded at both the scan and the response.
export const fetchFacetOptions = createServerFn({ method: 'GET' })
  .validator(toFacetRequest)
  .handler(async ({ data }): Promise<FacetOption[]> => {
    // The city picker's opening list is curated rather than scanned
    // (VEN-1061): see DEFAULT_CITIES. Nothing here touches the store, so it
    // needs neither the read-through cache nor the scan — and unlike the
    // derived lists below it is static, so it is safely cacheable at the edge
    // whatever the store holds.
    if (data.facet === 'city' && data.q === '') {
      cachePublicly()
      return defaultCityOptions(data.limit)
    }
    const options = await cache({
      type: 'facetOptions',
      params: [data.facet, data.q, data.limit],
      keep: (found) => found.length > 0,
      fetch: async () =>
        collectFacetOptions(
          await facetCandidateEvents(data.q, FACET_SCAN_CAP),
          data.facet,
          data.q,
          data.limit,
        ),
    })
    // No options means either a cold store or a query that matches nothing,
    // and this endpoint cannot tell them apart — the type-ahead's candidate
    // set is capped, so an empty result is not evidence the store is empty.
    // Caching it would pin dead filter pickers at the edge, so it stays
    // dynamic. Gated on the scanned options, not the returned ones: a city
    // query answered only out of the curated list is exactly that
    // can't-tell-them-apart case.
    if (options.length > 0) cachePublicly()
    // A typed city query keeps the curated cities in the running, or the
    // opening list would vanish on the first keystroke (see
    // cityOptionsForQuery).
    if (data.facet === 'city') {
      return cityOptionsForQuery(options, data.q, data.limit)
    }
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

// The persisted location selection off the request's cookie (VEN-1047), for
// the beforeLoad restore on the routes the top-bar control filters. Only the
// SSR pass calls this: on the client the restore reads document.cookie
// directly, so this never costs a navigation an extra round trip. Never
// publicly cached — the answer is one viewer's cookie.
export const fetchStoredLocation = createServerFn({ method: 'GET' }).handler(
  async (): Promise<LocationSelection | null> =>
    parseStoredLocation(getCookie(LOCATION_COOKIE)),
)

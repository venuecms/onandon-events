import { createServerFn } from '@tanstack/react-start'
import { cachePublicly } from '#/lib/http/public-cache'
import { cleanParam, numberParam } from '#/lib/search'
import {
  FACET_KINDS,
  collectFacetOptions,
  filterEvents,
  toEventFilters,
} from './filter'
import { ensureFresh, sortedStoredEvents } from './jetstream'
import { lookupEvent, toEventRef } from './lookup'
import { clampLimit, decodeCursor, paginateEvents } from './page'
import {
  countEvents,
  facetCandidateEvents,
  loadFeedPage,
  loadModes,
} from './store'
import type { FacetKind, FacetOption } from './filter'
import type { EventFilters, VenueEvent } from './types'

type EventsRequest = EventFilters & {
  cursor?: string
  limit?: number
}

export type EventsPayload = {
  events: VenueEvent[]
  nextCursor: string | null
  // How many events match the current filters across all pages — on the
  // first (cursor-less) page, which is the only one the UI reads it from.
  // A cursor page counts only from its cursor forward: the streaming walk
  // starts there, and counting what precedes it would re-read the pages
  // already served. Read this with `total`/`modes`, not on its own.
  matched: number
  // Whether `matched` is that count or a floor under it. The index path
  // reports a floor when a payload-dependent filter (location, or a wider
  // search than the geo grid narrows) stopped its walk with candidates left
  // to inspect — counting the rest would mean reading every payload, which is
  // the cost the paged feed exists to avoid. The UI renders a floor as "N+".
  matchedExact: boolean
  // Summary fields, present on the first (cursor-less) page only — optional
  // so a reader of a cursor page is forced to handle their absence instead
  // of receiving a plausible-looking zero.
  total?: number
  modes?: string[]
}

// The first page's summary fields. Independent of each other and of the page,
// so they share one round trip; and shared by both read paths, so the mode
// picker's options do not depend on which one served the request.
async function summaryFields(): Promise<{ total: number; modes: string[] }> {
  const [total, modes] = await Promise.all([countEvents(), loadModes()])
  return { total, modes }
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
    const { cursor, limit, ...filters } = data
    // One clock for the whole scroll session: the first page pins Date.now()
    // into the cursor, and every later page sorts, buckets, and slices under
    // that same frozen clock. That keeps the page sequence mutually
    // consistent — an event whose start time passes mid-session can't flip
    // buckets between pages and duplicate or get skipped.
    const now = decodeCursor(cursor)?.nowMs ?? Date.now()
    // Once, around both paths: a decline from the index path is followed by
    // the scan below, and neither should re-pay the freshness check.
    await ensureFresh()
    // Preferred path: slice the page out of the store's indexes, reading only
    // the payloads the page returns — or, for a filter the indexes cannot
    // decide on their own, streaming the ordered candidates a window at a
    // time until the page fills. It declines (null) only an index still
    // mid-backfill, which the scan below covers.
    const fast = await loadFeedPage(filters, { cursor, limit }, now)
    if (fast) {
      // An empty store is not an answer worth keeping: on a fresh deploy
      // ingestion may be seconds away (ensureFresh stands down while the cron
      // holds the lease), and pinning "0 events" at the edge would outlast it
      // by the whole window. A merely empty *result* — filters that match
      // nothing against a populated store — is a real answer and caches.
      //
      // `total` only proves population on first pages: the pg leg skips the
      // summary count on cursor pages (total 0 by construction, where the
      // redis leg pays zCard every page), so a cursor page caches on its own
      // events, probing the count only when it is empty — the scan path's
      // exact rule below.
      // The probe only decides cacheability — its failure must not reject a
      // page the store already answered. Unprobed reads as unpopulated: the
      // response still serves, it just isn't pinned at the edge.
      if (
        fast.total > 0 ||
        fast.events.length > 0 ||
        (cursor && (await countEvents().catch(() => 0)) > 0)
      ) {
        cachePublicly()
      }
      if (cursor) {
        return {
          events: fast.events,
          nextCursor: fast.nextCursor,
          matched: fast.matched,
          matchedExact: fast.matchedExact,
        }
      }
      return {
        events: fast.events,
        nextCursor: fast.nextCursor,
        matched: fast.matched,
        matchedExact: fast.matchedExact,
        total: fast.total,
        modes: fast.modes,
      }
    }
    // Fallback: the store narrows by text/tag first (prefix index in redis)
    // and returns the canonical feed order; the residual filters (geo, mode,
    // artist, location) run in memory and preserve it. The keyset cursor then
    // slices one page out of the filtered feed, so a client never ships more
    // than `limit` events per request no matter how large the match set is —
    // but unlike the fast path above, every candidate's payload is read to
    // get there.
    const matched = await sortedStoredEvents(filters, now)
    // `q` is NOT re-applied: every serving store answers it exactly (the
    // redis leg re-verifies truncated tokens itself, pg via the tsvector),
    // and the JS predicate reads no descriptions — re-filtering would drop
    // the description-only matches a pg-served answer includes (the map
    // caller's rule, see lib/map/functions.ts).
    const filtered = filterEvents(matched, { ...filters, q: undefined })
    const page = paginateEvents(filtered, { cursor, limit }, now)
    if (cursor) {
      // Cacheability is about the store, not the result: an empty result is a
      // real answer, while an empty store is one that ingestion may fill
      // seconds from now. A page with events already proves the store is
      // populated, so the extra probe is only paid when it is empty — and
      // that is the case most worth caching, because a text query matching
      // nothing is exactly what sends searchEventsByText through a full store
      // read on every request.
      // .catch: the probe decides cacheability only (see the fast path).
      if (page.events.length > 0 || (await countEvents().catch(() => 0)) > 0) {
        cachePublicly()
      }
      return {
        events: page.events,
        nextCursor: page.nextCursor,
        matched: filtered.length,
        // The scan read every candidate, so its count is never a floor.
        matchedExact: true,
      }
    }
    // Global store count and mode options, both read from the store rather
    // than derived from `matched`. The index path cannot derive them (that is
    // the point — it never reads the whole match set), so deriving them here
    // would make the same request answer with a different mode list depending
    // on which path served it. Same answer either way now.
    //
    // Awaited before the header is set, not after: a redis blip in this read
    // throws, and an error response already carrying s-maxage is the one thing
    // cachePublicly's contract forbids.
    const summary = await summaryFields()
    if (summary.total > 0) cachePublicly()
    return {
      events: page.events,
      nextCursor: page.nextCursor,
      matched: filtered.length,
      matchedExact: true,
      ...summary,
    }
  })

// Candidate events scanned per facet lookup, and the option bounds. The scan
// cap bounds the redis haul for one keystroke; the limit bounds the response.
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
// straight from the store (token-prefix index when a query is typed, a
// bounded browse slice otherwise), bounded at both the scan and the response.
export const fetchFacetOptions = createServerFn({ method: 'GET' })
  .validator(toFacetRequest)
  .handler(async ({ data }): Promise<FacetOption[]> => {
    const candidates = await facetCandidateEvents(data.q, FACET_SCAN_CAP)
    const options = collectFacetOptions(
      candidates,
      data.facet,
      data.q,
      data.limit,
    )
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
    const event = await lookupEvent(data.did, data.rkey)
    // A miss stays dynamic: an event that lands moments later must not be
    // answered 404 from the edge for the rest of the window.
    if (event) cachePublicly()
    return event
  })

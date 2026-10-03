import { createServerFn } from '@tanstack/react-start'
import { cleanParam, numberParam } from '#/lib/search'
import {
  FACET_KINDS,
  collectFacetOptions,
  collectModes,
  filterEvents,
  toEventFilters,
} from './filter'
import { searchStoredEvents } from './jetstream'
import { lookupEvent, toEventRef } from './lookup'
import { clampLimit, decodeCursor, paginateEvents } from './page'
import { countEvents, facetCandidateEvents } from './store'
import type { FacetKind, FacetOption } from './filter'
import type { EventFilters, VenueEvent } from './types'

type EventsRequest = EventFilters & {
  cursor?: string
  limit?: number
}

export type EventsPayload = {
  events: VenueEvent[]
  nextCursor: string | null
  // How many events match the current filters (across all pages).
  matched: number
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
    const { cursor, limit, ...filters } = data
    // One clock for the whole scroll session: the first page pins Date.now()
    // into the cursor, and every later page sorts, buckets, and slices under
    // that same frozen clock. That keeps the page sequence mutually
    // consistent — an event whose start time passes mid-session can't flip
    // buckets between pages and duplicate or get skipped.
    const now = decodeCursor(cursor)?.nowMs ?? Date.now()
    // The store narrows by text/tag first (prefix index in redis) and returns
    // the canonical feed order; the residual filters (geo, mode, artist,
    // location) run in memory and preserve it. The keyset cursor then slices
    // one page out of the filtered feed, so a client never ships more than
    // `limit` events per request no matter how large the match set is.
    const matched = await searchStoredEvents(filters, now)
    const filtered = filterEvents(matched, filters)
    const page = paginateEvents(filtered, { cursor, limit }, now)
    if (cursor) {
      return {
        events: page.events,
        nextCursor: page.nextCursor,
        matched: filtered.length,
      }
    }
    return {
      events: page.events,
      nextCursor: page.nextCursor,
      matched: filtered.length,
      // Global store count (cheap zCard) and the mode picker's options (few
      // by nature — high-cardinality facets go through fetchFacetOptions).
      total: await countEvents(),
      modes: collectModes(matched),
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
    return collectFacetOptions(candidates, data.facet, data.q, data.limit)
  })

export const fetchEvent = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<VenueEvent | null> => {
    return lookupEvent(data.did, data.rkey)
  })

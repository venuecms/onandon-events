import { cache } from '../cache.ts'
import { collectFacetOptions } from './filter.ts'
import { facetCandidateEvents } from './store.ts'
import type { FacetOption, FacetRequest } from '@onandon-events/contracts'

// Type-ahead lookup for the searchable filter pickers. Unlike the feed's
// facets this is independent of the current filter state: candidates come
// straight from the store (the tsquery when a query is typed, a bounded browse
// slice otherwise), bounded at both the scan and the response.
//
// Here rather than in each caller because the cache key is the *request* —
// facet, query and limit — and not the scan cap. Two copies of that cap would
// share one key, so raising it in one service would be answered for the TTL
// with the other's narrower scan.

// Candidate events scanned per lookup. The scan cap bounds what one keystroke
// reads; the request's own limit bounds the response.
const FACET_SCAN_CAP = 1000

export function loadFacetOptions(
  request: FacetRequest,
): Promise<FacetOption[]> {
  const { facet, q, limit } = request
  return cache({
    type: 'facetOptions',
    params: [facet, q, limit],
    // No options means either a cold store or a query that matches nothing,
    // and this read cannot tell them apart — the candidate set is capped, so
    // an empty result is not evidence the store is empty.
    keep: (found) => found.length > 0,
    fetch: async () =>
      collectFacetOptions(
        await facetCandidateEvents(q, FACET_SCAN_CAP),
        facet,
        q,
        limit,
      ),
  })
}

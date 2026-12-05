import { cache } from '../cache.ts'
import { admitFacetRequest } from '../cache-admission.ts'
import { collectFacetOptions } from './filter.ts'
import { facetCandidateEvents } from './store.ts'
import type { FacetOption, FacetRequest } from '@onandon/events-contracts'

// Here rather than in each caller: the cache key is the request, not the scan
// cap, so two copies of the cap would share one key.

const FACET_SCAN_CAP = 1000

export function loadFacetOptions(
  request: FacetRequest,
): Promise<FacetOption[]> {
  const { facet, q, limit } = request
  const admission = admitFacetRequest(request)
  return cache({
    type: 'facetOptions',
    params: admission.params,
    shared: admission.shared,
    // The candidate set is capped, so an empty result is no evidence of an empty store.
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

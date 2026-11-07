// The beforeLoad half of the persisted location (VEN-1047): given a route's
// validated search, the search it should be redirected to — or null when the
// URL already says where, or the stored selection is Anywhere/absent. Lives
// apart from location-selection.ts only because it reaches the server fn,
// which imports that module back for the cookie parse.
//
// beforeLoad rather than a post-hydration effect, deliberately: an effect
// restores *after* SSR has rendered and fetched the unlocated feed, so every
// return visit would pay the page's read twice and swap content under the
// viewer. In beforeLoad the redirect happens before the loader runs — the
// first and only fetch is the located one, server and client alike.

import { fetchStoredLocation } from './functions'
import { hasLocationParams } from './filter'
import { readLocationSelection, storedLocationPatch } from './location-selection'
// Aliased like the routes do: the analytics wiring guard recognizes the
// component of the same name by its opening-tag spelling, which a generic
// type position would otherwise reproduce.
import type { EventFilters as Filters } from './types'

export async function restoredLocationSearch(
  search: Filters,
): Promise<Filters | null> {
  if (hasLocationParams(search)) return null
  // On the client the cookie is at hand; during SSR it rides the request and
  // the server fn is a direct call, so neither side pays a network trip.
  const selection =
    typeof document === 'undefined'
      ? await fetchStoredLocation()
      : readLocationSelection()
  const patch = storedLocationPatch(selection)
  return patch ? { ...search, ...patch } : null
}

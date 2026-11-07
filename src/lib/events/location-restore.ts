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

import { redirect } from '@tanstack/react-router'
import { fetchStoredLocation } from './functions'
import { hasLocationParams } from './filter'
import {
  readLocationSelection,
  storedLocationPatch,
} from './location-selection'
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

// The restore itself: redirect to the stored location, or return having done
// nothing. One body for every route the location control filters, so the
// copies cannot drift. `replace` keeps the location-less URL out of history,
// where Back would re-enter this and bounce forward again. The raw search
// rides under the validated one so params that aren't filters
// (`?utm_source=`) survive the redirect — the validated object holds only
// filter keys, and rebuilding the query string from it alone dropped the
// rest. ('/' calls this from its own beforeLoad, behind a signed-in gate —
// known there since the session moved into root context — because signed out
// the page is the hero, and a stored city must not turn the front door into
// a redirect.)
export async function restoreStoredLocation(
  to: '/' | '/events' | '/map',
  search: Filters,
  rawSearch: unknown,
): Promise<void> {
  const restored = await restoredLocationSearch(search)
  if (!restored) return
  const extras =
    typeof rawSearch === 'object' && rawSearch !== null
      ? (rawSearch as Record<string, unknown>)
      : {}
  throw redirect({ to, search: { ...extras, ...restored }, replace: true })
}

// The one-line wiring for the routes whose beforeLoad is nothing else.
export function locationRestoreBeforeLoad(to: '/events' | '/map') {
  return ({
    search,
    location,
  }: {
    search: Filters
    location: { search: unknown }
  }): Promise<void> => restoreStoredLocation(to, search, location.search)
}

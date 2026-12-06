import { toUrlFilters } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

/** `following` narrows the map to the viewer's follows; without it, every event. */
export type MapSearch = EventFilters & { following?: true }

// The router JSON-parses search params, so `?following=1` arrives as a number.
function flagParam(value: unknown): true | undefined {
  if (value === true || value === 1) return true
  return value === 'true' || value === '1' ? true : undefined
}

export function toMapSearch(data: Record<string, unknown>): MapSearch {
  return { ...toUrlFilters(data), following: flagParam(data.following) }
}

/** `following` chooses the endpoint; sending it on would reach the API as a filter nobody reads. */
export function mapFilters(search: MapSearch): EventFilters {
  const { following, ...filters } = search
  return filters
}

/**
 * The flag as a form control, for the filter bar's native GET submit: that
 * rebuilds the whole query from named controls, so a search made before
 * hydration would otherwise land back on the default map.
 */
export function mapScopeParams(
  search: MapSearch,
): Record<string, string> | undefined {
  return search.following ? { following: 'true' } : undefined
}

/** Who the pins are read for. The default map has no viewer, so it is the public one. */
export function mapScopeDid(
  search: MapSearch,
  viewerDid: string | null,
): string | null {
  return search.following ? viewerDid : null
}

export type MapScopeToggle = {
  labelKey: 'map.scope.showAll' | 'map.scope.showFollowed'
  search: MapSearch
}

/**
 * The link between the two maps, named after the flag rather than the scope the
 * read answered with. Neither direction is gated on that scope: the default read
 * never asks the followed endpoint, so it cannot know whether the follows have
 * anything to plot, and a flagged read that fell through to the public map still
 * owes the one link that clears the flag. A viewer with nothing plottable
 * followed pays a session read to find that out and lands on the same map.
 *
 * Null for a signed-out viewer, who has no follows. Offered with no filter in
 * force too, where the map answers `needs-location`: that page asks for a
 * location and keeps this link, and the alternative hides the whole choice from
 * a viewer who picked "anywhere".
 */
export function mapScopeToggle(
  search: MapSearch,
  signedIn: boolean,
): MapScopeToggle | null {
  if (!signedIn) return null
  return search.following
    ? { labelKey: 'map.scope.showAll', search: mapFilters(search) }
    : {
        labelKey: 'map.scope.showFollowed',
        search: { ...search, following: true },
      }
}

import { toUrlFilters } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'
import type { MapScope } from './points'

/** `all` asks for every event rather than the viewer's follows. */
export type MapSearch = EventFilters & { all?: true }

// The router JSON-parses search params, so `?all=1` arrives as a number.
function flagParam(value: unknown): true | undefined {
  if (value === true || value === 1) return true
  return value === 'true' || value === '1' ? true : undefined
}

export function toMapSearch(data: Record<string, unknown>): MapSearch {
  return { ...toUrlFilters(data), all: flagParam(data.all) }
}

/** `all` chooses the endpoint; sending it on would split the public map's CDN cache. */
export function mapFilters(search: MapSearch): EventFilters {
  const { all, ...filters } = search
  return filters
}

/**
 * The flag as a form control, for the filter bar's native GET submit: that
 * rebuilds the whole query from named controls, so a search made before
 * hydration would otherwise land back on the followed map.
 */
export function mapScopeParams(
  search: MapSearch,
): Record<string, string> | undefined {
  return search.all ? { all: 'true' } : undefined
}

/** Who the pins are read for. The public map has no viewer, which is what `all` asks for. */
export function mapScopeDid(
  search: MapSearch,
  viewerDid: string | null,
): string | null {
  return search.all ? null : viewerDid
}

export type MapScopeToggle = {
  labelKey: 'map.scope.showAll' | 'map.scope.showFollowed'
  search: MapSearch
}

/**
 * The link between the two maps, or null where there is only one: a signed-out
 * viewer, or a signed-in one whose follows have nothing to plot, already sees
 * every event.
 *
 * Offered with no filter in force too, where the public map answers
 * `needs-location`: that page asks for a location and keeps this link, and the
 * alternative hides the whole choice from a viewer who picked "anywhere".
 */
export function mapScopeToggle(
  scope: MapScope,
  search: MapSearch,
  signedIn: boolean,
): MapScopeToggle | null {
  if (!signedIn) return null
  // Ungated, unlike the branch below: a flagged read never asks the followed
  // endpoint, so it cannot know whether the follows have anything to plot.
  // Offering a link that lands on the same map costs one wasted read; gating it
  // on a scope we can't see would strand a viewer on the flagged map.
  if (search.all) {
    return { labelKey: 'map.scope.showFollowed', search: mapFilters(search) }
  }
  return scope === 'followed'
    ? { labelKey: 'map.scope.showAll', search: { ...search, all: true } }
    : null
}

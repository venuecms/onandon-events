import { cache } from '../cache.ts'
import { hasActiveFilters, hasGeoCoords } from '../events/filter.ts'
import { ensureFresh } from '../events/jetstream.ts'
import { countEvents, loadMapEvents, loadModes } from '../events/store.ts'
import { toMapEventsPayload } from './points.ts'
import type {
  EventFilters,
  MapEventsData,
  MapEventsPayload,
  NearPoint,
} from '@atoll/contracts'

// The signed-out map. Here rather than in each caller because both the server
// fn and the Hono route answer from the `mapEvents` entries — one keyed on the
// filters, one on the constant 'summary' — and the projection behind them is
// not in either key. Two copies would share both keys.

// An active geo filter also decides which coordinate of a multi-location event
// gets pinned: the one that put it in range.
function nearPoint(filters: EventFilters): NearPoint | undefined {
  return hasGeoCoords(filters)
    ? { lat: filters.lat, lng: filters.lng }
    : undefined
}

/** The index-wide numbers every response carries. Public, so it is cached. */
export function loadMapSummary(): Promise<{
  total: number
  modes: string[]
}> {
  return cache({
    type: 'mapEvents',
    params: ['summary'],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      await ensureFresh()
      const [total, modes] = await Promise.all([countEvents(), loadModes()])
      return { total, modes }
    },
  })
}

/**
 * What a viewer with no followed events gets. With no filter there is nothing
 * to show yet and the page asks for a location; with one, it is the public map
 * of whatever matches.
 */
export async function loadPublicMap(
  filters: EventFilters,
): Promise<MapEventsPayload> {
  if (!hasActiveFilters(filters)) {
    const summary = await loadMapSummary()
    return {
      ...summary,
      pins: [],
      matched: 0,
      plottable: 0,
      plotted: 0,
      scope: 'needs-location',
    }
  }
  const data = await cache<MapEventsData>({
    type: 'mapEvents',
    params: [filters],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      // Every filter is the feed's WHERE clause, so the map shows exactly the
      // set the feed would list, and its mode picker reads the same store-wide
      // set. Only the plottable rows cross the wire: the counts are computed
      // in SQL, and those rows leave their prose and media behind.
      await ensureFresh()
      const [{ events, matched, plottable }, summary] = await Promise.all([
        loadMapEvents(filters, Date.now()),
        loadMapSummary(),
      ])
      return toMapEventsPayload(
        events,
        { ...summary, matched, plottable },
        nearPoint(filters),
      )
    },
  })
  return { ...data, scope: 'all' }
}

/**
 * The followed map's own projection, for the viewer leg: the same geometry,
 * over rows the caller has already scoped to the venues they follow. Nothing
 * built from a follow list may reach redis or the edge, so this one is not
 * cached — only the summary it carries is.
 */
export function toFollowedMap(
  events: Parameters<typeof toMapEventsPayload>[0],
  summary: Pick<MapEventsData, 'total' | 'matched' | 'plottable' | 'modes'>,
  filters: EventFilters,
): MapEventsPayload {
  return {
    ...toMapEventsPayload(events, summary, nearPoint(filters)),
    scope: 'followed',
  }
}

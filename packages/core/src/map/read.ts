import { cache } from '../cache.ts'
import { admitMapFilters, sharesEmptyAnswer } from '../cache-admission.ts'
import { listFollowedDids } from '../curation/curation.ts'
import { hasActiveFilters, hasGeoCoords } from '../events/filter.ts'
import { ensureFresh } from '../events/jetstream.ts'
import {
  countEvents,
  hasPlottableEvents,
  loadMapEvents,
  loadModes,
} from '../events/store.ts'
import { toMapEventsPayload } from './points.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type {
  EventFilters,
  MapEventsData,
  MapEventsPayload,
  NearPoint,
} from '@onandon/events-contracts'

function nearPoint(filters: EventFilters): NearPoint | undefined {
  return hasGeoCoords(filters)
    ? { lat: filters.lat, lng: filters.lng }
    : undefined
}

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
  const admission = admitMapFilters(filters)
  const data = await cache<MapEventsData>({
    type: 'mapEvents',
    params: admission.params,
    shared: admission.shared,
    keep: ({ total }) => total > 0,
    // Nothing plotted is worth another instance's redis only where the filters
    // are a set we bound; a text filter that plotted nothing is a key we
    // cannot tell from one a viewer typed.
    share: ({ pins }) => pins.length > 0 || sharesEmptyAnswer(filters),
    fetch: async () => {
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
 * Falls through to the public map when followed venues have nothing plottable.
 * Session-scoped: nothing built from the follow list may reach redis or the edge.
 */
export async function readFollowedMapEvents(
  getSession: ReadViewerSession,
  filters: EventFilters,
): Promise<MapEventsPayload> {
  const session = await getSession()
  if (!session) return loadPublicMap(filters)
  const followed = await listFollowedDids(session)
  if (!(await hasPlottableEvents(followed))) return loadPublicMap(filters)
  await ensureFresh()
  const [{ events, matched, plottable }, summary] = await Promise.all([
    loadMapEvents(filters, Date.now(), followed),
    loadMapSummary(),
  ])
  return {
    ...toMapEventsPayload(
      events,
      { ...summary, matched, plottable },
      nearPoint(filters),
    ),
    scope: 'followed',
  }
}

// The map's two reads. readPublicMap is session-free and cached; the followed
// one is scoped to the viewer's follow list, so nothing it builds from that
// list may reach redis or the edge.

import { cache } from '../cache.ts'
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
} from '@atoll/contracts'

// An active geo filter also decides which coordinate of a multi-location event
// gets pinned: the one that put it in range.
function nearPoint(filters: EventFilters) {
  return hasGeoCoords(filters)
    ? { lat: filters.lat, lng: filters.lng }
    : undefined
}

// The index-wide numbers every response carries. Public, so it is cached.
function loadMapSummary() {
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

// What a viewer with no followed events gets. With no filter there is nothing
// to show yet, and the page asks for a location. With one, it is the public
// map of whatever matches.
export async function readPublicMap(
  data: EventFilters,
): Promise<MapEventsPayload> {
  if (!hasActiveFilters(data)) {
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
  const payload = await cache<MapEventsData>({
    type: 'mapEvents',
    params: [data],
    keep: ({ total }) => total > 0,
    fetch: async () => {
      // Every filter is the feed's WHERE clause, so the map shows exactly the
      // set the feed would list, and its mode picker reads the same store-wide
      // set. Only the plottable rows cross the wire: the counts are computed in
      // SQL, and those rows leave their prose and media behind.
      await ensureFresh()
      const [{ events, matched, plottable }, summary] = await Promise.all([
        loadMapEvents(data, Date.now()),
        loadMapSummary(),
      ])
      return toMapEventsPayload(
        events,
        { ...summary, matched, plottable },
        nearPoint(data),
      )
    },
  })
  return { ...payload, scope: 'all' }
}

// The signed-in map: events from venues the viewer follows, with their filters
// applied. "Has followed events" ignores those filters, so a filter that
// matches nothing reads as an empty followed map rather than asking for a
// location. A viewer whose followed venues have nothing plottable falls through
// to the public read: if they counted as having followed events, sharing a
// location would still leave them with an empty map.
//
// Session-scoped, so nothing built from the follow list may reach Redis or the
// edge. `readPublicMap` only caches what it reads without one.
export async function readFollowedMapEvents(
  getSession: ReadViewerSession,
  data: EventFilters,
): Promise<MapEventsPayload> {
  const session = await getSession()
  if (!session) return readPublicMap(data)
  const followed = await listFollowedDids(session)
  if (!(await hasPlottableEvents(followed))) return readPublicMap(data)
  await ensureFresh()
  const [{ events, matched, plottable }, summary] = await Promise.all([
    loadMapEvents(data, Date.now(), followed),
    loadMapSummary(),
  ])
  return {
    ...toMapEventsPayload(
      events,
      { ...summary, matched, plottable },
      nearPoint(data),
    ),
    scope: 'followed',
  }
}

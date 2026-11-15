import { createServerFn } from '@tanstack/react-start'
import { eventFiltersInputSchema } from '@atoll/contracts'
import { getSession } from '#/lib/auth/session'
import { listFollowedDids } from '@atoll/core/curation/curation'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { hasPlottableEvents, loadMapEvents } from '@atoll/core/events/store'
import { cachePublicly } from '#/lib/http/public-cache'
import {
  loadMapSummary,
  loadPublicMap,
  toFollowedMap,
} from '@atoll/core/map/read'
import type { MapEventsPayload } from './points'

// Only createServerFn values and types may be exported from this module: a
// plain export here would pin the redis store into the client bundle (see
// client-safe-imports.test.ts). The projection itself lives in ./points.

// The signed-out map. It reads no session, so a populated response can be
// pinned at the edge. An empty store may be seconds from filling (see
// fetchEvents), so an empty one is not.
export const fetchMapEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<MapEventsPayload> => {
    const payload = await loadPublicMap(data)
    if (payload.total > 0) cachePublicly()
    return payload
  })

// The signed-in map: events from venues the viewer follows, with their filters
// applied. "Has followed events" ignores those filters, so a filter that
// matches nothing reads as an empty followed map rather than asking for a
// location. A viewer whose followed venues have nothing plottable falls through
// to the public read: if they counted as having followed events, sharing a
// location would still leave them with an empty map.
//
// Session-scoped, so nothing built from the follow list may reach Redis or the
// edge. `readPublicMap` only caches what it reads without one.
export const fetchFollowedMapEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<MapEventsPayload> => {
    const session = await getSession()
    if (!session) return loadPublicMap(data)
    const followed = await listFollowedDids(session)
    if (!(await hasPlottableEvents(followed))) return loadPublicMap(data)
    await ensureFresh()
    const [{ events, matched, plottable }, summary] = await Promise.all([
      loadMapEvents(data, Date.now(), followed),
      loadMapSummary(),
    ])
    return toFollowedMap(events, { ...summary, matched, plottable }, data)
  })

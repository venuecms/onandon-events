import { createServerFn } from '@tanstack/react-start'
import { eventFiltersInputSchema } from '@onandon-events/contracts'
import {
  loadPublicMap,
  readFollowedMapEvents,
} from '@onandon-events/core/map/read'
import { cachePublicly } from '#/lib/http/public-cache'
import { getSession } from '#/lib/auth/session'
import type { MapEventsPayload } from './points'

// Only createServerFn values and types may be exported from this module: a
// plain export here would pin the redis store into the client bundle (see
// client-safe-imports.test.ts). The reads themselves live in
// @onandon-events/core/map/read, which apps/api serves from too.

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

// The signed-in map. Session-scoped, so nothing built from the follow list may
// reach Redis or the edge.
export const fetchFollowedMapEvents = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(({ data }): Promise<MapEventsPayload> =>
    readFollowedMapEvents(getSession, data),
  )

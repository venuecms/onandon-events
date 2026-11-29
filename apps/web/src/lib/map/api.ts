import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type { EventFilters } from '#/lib/events/types'
import type { MapEventsPayload } from './points'

// Two endpoints: the signed-out map is edge-cacheable, the signed-in one is
// built from the viewer's follows and isn't.

export function fetchMapEvents(
  filters: EventFilters,
  options?: RequestOptions,
): Promise<MapEventsPayload> {
  return api().map.events(filters, options)
}

export function fetchFollowedMapEvents(
  filters: EventFilters,
  options?: RequestOptions,
): Promise<MapEventsPayload> {
  return api().map.followed(filters, options)
}

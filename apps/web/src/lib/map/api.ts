import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type { EventFilters } from '#/lib/events/types'
import type { MapEventsPayload } from './points'

// The signed-out map reads no session and is edge-cacheable; the signed-in one
// is built from the viewer's follow list and is not. Two endpoints for that
// reason — see @onandon/events-core/map/read.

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

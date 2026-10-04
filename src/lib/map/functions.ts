import { createServerFn } from '@tanstack/react-start'
import { filterEvents, toEventFilters } from '#/lib/events/filter'
import { searchStoredEvents } from '#/lib/events/jetstream'
import { countEvents } from '#/lib/events/store'
import { MAP_POINT_CAP, toMapEventsPayload } from './points'
import type { MapEventsPayload } from './points'

// Only createServerFn values and types may be exported from this module: a
// plain export here would pin the redis store into the client bundle (see
// client-safe-imports.test.ts). The projection itself lives in ./points.

// The map's whole dataset for the active filters, in one request. There is no
// pagination to keep consistent — the response is bounded by MAP_POINT_CAP
// instead — so unlike the feed this needs no frozen clock.
export const fetchMapEvents = createServerFn({ method: 'GET' })
  .validator(toEventFilters)
  .handler(async ({ data }): Promise<MapEventsPayload> => {
    // Same two-step narrowing as the feed: the store's text/tag index first,
    // then the residual filters (geo, mode, artist, location) in memory. The
    // map therefore shows exactly the set the feed would list. Both sets go
    // to the payload — the mode picker is built from the wider one.
    const candidates = await searchStoredEvents(data)
    const matched = filterEvents(candidates, data)
    // An active geo filter also decides which coordinate of a multi-location
    // event gets pinned — the one that put it in range.
    const near =
      data.lat !== undefined && data.lng !== undefined
        ? { lat: data.lat, lng: data.lng }
        : undefined
    return toMapEventsPayload(
      candidates,
      matched,
      await countEvents(),
      MAP_POINT_CAP,
      near,
    )
  })

import { createServerFn } from '@tanstack/react-start'
import { cache } from '#/lib/cache'
import { toEventFilters } from '#/lib/events/filter'
import { ensureFresh } from '#/lib/events/jetstream'
import { countEvents, loadMapEvents, loadModes } from '#/lib/events/store'
import { cachePublicly } from '#/lib/http/public-cache'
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
    const payload = await cache({
      type: 'mapEvents',
      params: [data],
      keep: ({ total }) => total > 0,
      fetch: async () => {
        // Every filter is the feed's WHERE clause, so the map shows exactly the
        // set the feed would list, and its mode picker reads the same
        // store-wide set. Only the capped, plottable slice crosses the wire:
        // the counts are computed in SQL, and those rows leave their prose and
        // media behind.
        await ensureFresh()
        const [{ events, matched, plottable }, total, modes] =
          await Promise.all([
            loadMapEvents(data, MAP_POINT_CAP, Date.now()),
            countEvents(),
            loadModes(),
          ])
        // An active geo filter also decides which coordinate of a
        // multi-location event gets pinned — the one that put it in range.
        const near =
          data.lat !== undefined && data.lng !== undefined
            ? { lat: data.lat, lng: data.lng }
            : undefined
        return toMapEventsPayload(
          events,
          { total, matched, plottable, modes },
          MAP_POINT_CAP,
          near,
        )
      },
    })
    // An empty store may be seconds from filling (see fetchEvents), so only a
    // populated one is pinned at the edge. The map reads no session.
    if (payload.total > 0) cachePublicly()
    return payload
  })

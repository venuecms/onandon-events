import { createServerFn } from '@tanstack/react-start'
import { filterEvents, toEventFilters } from '#/lib/events/filter'
import { ensureFresh, sortedStoredEvents } from '#/lib/events/jetstream'
import { countEvents, loadModes } from '#/lib/events/store'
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
    // map therefore shows exactly the set the feed would list, and its mode
    // picker reads the same index-wide set the feed's does. `q` is NOT
    // re-applied: every serving store already answers it exactly (redis
    // re-verifies truncated tokens itself, postgres via the tsvector), and
    // the JS predicate's haystack is narrower than postgres's — it reads no
    // descriptions — so re-filtering here would drop the description-only
    // matches the feed shows.
    await ensureFresh()
    const candidates = await sortedStoredEvents(data)
    const matched = filterEvents(candidates, { ...data, q: undefined })
    // An active geo filter also decides which coordinate of a multi-location
    // event gets pinned — the one that put it in range.
    const near =
      data.lat !== undefined && data.lng !== undefined
        ? { lat: data.lat, lng: data.lng }
        : undefined
    const [total, modes] = await Promise.all([countEvents(), loadModes()])
    return toMapEventsPayload(matched, total, modes, MAP_POINT_CAP, near)
  })

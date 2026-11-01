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
    // Two steps, because this is the one read with no pagination to narrow
    // it: the store answers `q`/`tag`, then the residual filters (geo, mode,
    // artist, location) run over the result in memory. The map therefore
    // shows exactly the set the feed would list, and its mode picker reads
    // the same store-wide set the feed's does.
    //
    // `q` is NOT re-applied. VEN-980 unified the two haystacks over
    // descriptions — matchesQuery reads them now — but one asymmetry is
    // older and survives: search_text carries the UNION of the record's
    // artist tokens and the sidecar's, while matchesQuery reads the MERGED
    // event, where a non-empty sidecar replaces the record's credits
    // (mergeArtists). So pg can match a credit the merged event dropped, and
    // re-filtering here would pull a pin off the map that the feed lists.
    // Unreachable today (parsed atproto events never carry `artists`, so the
    // union and the merge coincide) and left alone rather than papered over:
    // the fix is splitting record_text's artist half out so the SQL can
    // apply the same sidecar-wins rule the `artist` clause already does.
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

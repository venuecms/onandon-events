import { createRoute, z } from '@hono/zod-openapi'
import { BOOKMARK_COLLECTION, isDid } from '@atoll/contracts/primitives'
import { BRAND_SLUG } from '@atoll/core/brand'
import { buildCalendar, selectSavedEvents } from '@atoll/core/calendar/ics'
import { savedCandidateUris } from '@atoll/core/curation/feed'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@atoll/core/events/backfill'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { loadEventsByUris } from '@atoll/core/events/store'
import { ApiError, notFound, problemSchema } from '../errors.ts'
import { contentOrigin } from './origin.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Public iCalendar feed of one account's saved events, keyed by DID so
// calendar apps can poll it without cookies. Bookmarks are public records in
// the viewer's own repo (community.lexicon.bookmarks.bookmark), so this
// exposes nothing that com.atproto.repo.listRecords doesn't already.

export interface CalendarDeps {
  resolvePdsFn: typeof resolvePds
  listRecordsFn: typeof listAllRecords
  ensureFreshFn: typeof ensureFresh
  loadEventsFn: typeof loadEventsByUris
}

const DEFAULT_DEPS: CalendarDeps = {
  resolvePdsFn: resolvePds,
  listRecordsFn: listAllRecords,
  ensureFreshFn: ensureFresh,
  loadEventsFn: loadEventsByUris,
}

export const calendarRoute = createRoute({
  method: 'get',
  path: '/api/calendar.ics',
  tags: ['subscriptions'],
  summary: "An account's saved events as an iCalendar feed",
  request: {
    query: z.object({
      did: z
        .string()
        .trim()
        .refine(isDid, 'a DID is required')
        .openapi({ example: 'did:plc:3kqj4w6yvqhrnqyvhxsutnrm' }),
    }),
  },
  responses: {
    200: {
      description: 'The calendar, as RFC 5545 text',
      content: { 'text/calendar': { schema: z.string() } },
    },
    400: {
      description: 'The `did` parameter is missing or is not a DID',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
    404: {
      description: 'No PDS could be resolved for the DID',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
    502: {
      description: "The account's PDS could only be read in part",
      content: { 'application/problem+json': { schema: problemSchema } },
    },
  },
})

export function calendarHandler(
  deps: Partial<CalendarDeps> = {},
): RouteHandler<typeof calendarRoute, ApiEnv> {
  const { resolvePdsFn, listRecordsFn, ensureFreshFn, loadEventsFn } = {
    ...DEFAULT_DEPS,
    ...deps,
  }
  return async (c) => {
    const { did } = c.req.valid('query')
    const pds = await resolvePdsFn(did, timedFetch)
    if (!pds) throw notFound('No PDS could be resolved for that DID')

    const { records, failed } = await listRecordsFn(
      pds,
      did,
      BOOKMARK_COLLECTION,
      timedFetch,
    )
    // A partial bookmark read must fail the poll: calendar apps keep their
    // last good copy on error, but would silently drop events on a truncated
    // 200.
    if (failed) {
      throw new ApiError(502, 'upstream_partial', 'The PDS read was partial')
    }
    const subjects = records.flatMap((rec) =>
      typeof rec.value.subject === 'string' ? [rec.value.subject] : [],
    )
    // Only the rows this calendar can show, and only once the bookmarks are
    // known: calendar apps poll this unattended, per subscriber.
    await ensureFreshFn()
    const candidates = savedCandidateUris(subjects)
    const stored = candidates.length ? await loadEventsFn(candidates) : []
    const events = selectSavedEvents(stored, subjects)
    const body = buildCalendar(events, { origin: contentOrigin(c.req.url) })

    return c.body(body, 200, {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `inline; filename="${BRAND_SLUG}-saved.ics"`,
      // s-maxage so the CDN answers repeat polls too: max-age alone only
      // spares a client that keeps its own copy. Bookmarks that found no
      // events may mean a cold store, and pinning that empty calendar would
      // drop every event from a subscriber's app.
      'cache-control':
        candidates.length && !stored.length
          ? 'no-store'
          : 'public, max-age=300, s-maxage=300',
    })
  }
}

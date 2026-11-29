import { createRoute, z } from '@hono/zod-openapi'
import {
  BOOKMARK_COLLECTION,
  isDid,
} from '@onandon/events-contracts/primitives'
import { BRAND_SLUG } from '@onandon/events-core/brand'
import {
  buildCalendar,
  calendarCacheControl,
  selectSavedEvents,
} from '@onandon/events-core/calendar/ics'
import {
  recordSubjects,
  savedCandidateUris,
} from '@onandon/events-core/curation/feed'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@onandon/events-core/events/backfill'
import { ensureFresh } from '@onandon/events-core/events/jetstream'
import { loadEventsByUris } from '@onandon/events-core/events/store'
import { ApiError, notFound } from '../errors.ts'
import { RATE_LIMIT_PROBLEM, problem } from './viewer-route.ts'
import { contentOrigin } from './origin.ts'
import { PUBLIC } from '../security.ts'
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
  security: PUBLIC,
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
    ...RATE_LIMIT_PROBLEM,
    200: {
      description: 'The calendar, as RFC 5545 text',
      content: { 'text/calendar': { schema: z.string() } },
    },
    400: problem(400, 'The `did` parameter is missing or is not a DID', {
      issues: [{ path: 'did', message: 'a DID is required' }],
    }),
    404: problem(404, 'No PDS could be resolved for the DID', {
      detail: 'No PDS could be resolved for that DID',
    }),
    // The route's own code, and no detail: this is a 5xx, and `toProblem`
    // withholds the message of every one it is given as an `ApiError`.
    502: problem(502, "The account's PDS could only be read in part", {
      code: 'upstream_partial',
    }),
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
    const subjects = recordSubjects(records)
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
      'cache-control': calendarCacheControl(candidates.length, stored.length),
    })
  }
}

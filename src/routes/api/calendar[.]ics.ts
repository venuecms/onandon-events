import { createFileRoute } from '@tanstack/react-router'
import { BRAND_SLUG } from '#/lib/brand'
import { buildCalendar, selectSavedEvents } from '#/lib/calendar/ics'
import { BOOKMARK_COLLECTION } from '#/lib/curation/types'
import { listAllRecords, resolvePds, timedFetch } from '#/lib/events/backfill'
import { getAllEvents } from '#/lib/events/jetstream'
import { isDid } from '#/lib/url'

// Public iCalendar feed of one account's saved events, keyed by DID so
// calendar apps can poll it without cookies. Bookmarks are public records in
// the viewer's own repo (community.lexicon.bookmarks.bookmark), so this
// exposes nothing that com.atproto.repo.listRecords doesn't already.
export const Route = createFileRoute('/api/calendar.ics')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url)
        const did = url.searchParams.get('did')?.trim() ?? ''
        if (!isDid(did)) {
          return Response.json({ error: 'invalid did' }, { status: 400 })
        }
        // The store read is independent of the viewer's PDS reads — start it
        // now, await it after. The stray-catch keeps an early 404/502 return
        // from turning a store failure into an unhandled rejection.
        const allEvents = getAllEvents()
        allEvents.catch(() => {})
        const pds = await resolvePds(did, timedFetch)
        if (!pds) {
          return Response.json({ error: 'unknown did' }, { status: 404 })
        }
        const { records, failed } = await listAllRecords(
          pds,
          did,
          BOOKMARK_COLLECTION,
          timedFetch,
        )
        // A partial bookmark read must fail the poll: calendar apps keep
        // their last good copy on error, but would silently drop events on
        // a truncated 200.
        if (failed) {
          return Response.json({ error: 'pds unavailable' }, { status: 502 })
        }
        const subjects = records.flatMap((rec) =>
          typeof rec.value.subject === 'string' ? [rec.value.subject] : [],
        )
        const events = selectSavedEvents(await allEvents, subjects)
        const body = buildCalendar(events, { origin: url.origin })
        return new Response(body, {
          headers: {
            'content-type': 'text/calendar; charset=utf-8',
            'content-disposition': `inline; filename="${BRAND_SLUG}-saved.ics"`,
            'cache-control': 'public, max-age=300',
          },
        })
      },
    },
  },
})

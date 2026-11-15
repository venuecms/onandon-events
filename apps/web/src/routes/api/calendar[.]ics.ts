import { createFileRoute } from '@tanstack/react-router'
import { BRAND_SLUG } from '#/lib/brand'
import { buildCalendar, selectSavedEvents } from '@atoll/core/calendar/ics'
import { savedCandidateUris } from '#/lib/curation/feed'
import { BOOKMARK_COLLECTION } from '#/lib/curation/types'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@atoll/core/events/backfill'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { loadEventsByUris } from '@atoll/core/events/store'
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
        // Only the rows this calendar can show, and only once the bookmarks
        // are known: calendar apps poll this unattended, per subscriber.
        await ensureFresh()
        const candidates = savedCandidateUris(subjects)
        const stored = candidates.length
          ? await loadEventsByUris(candidates)
          : []
        const events = selectSavedEvents(stored, subjects)
        const body = buildCalendar(events, { origin: url.origin })
        return new Response(body, {
          headers: {
            'content-type': 'text/calendar; charset=utf-8',
            'content-disposition': `inline; filename="${BRAND_SLUG}-saved.ics"`,
            // s-maxage so the CDN answers repeat polls too: max-age alone
            // only spares a client that keeps its own copy. Bookmarks that
            // found no events may mean a cold store, and pinning that empty
            // calendar would drop every event from a subscriber's app.
            'cache-control':
              candidates.length && !stored.length
                ? 'no-store'
                : 'public, max-age=300, s-maxage=300',
          },
        })
      },
    },
  },
})

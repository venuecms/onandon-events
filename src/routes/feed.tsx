import { Link, createFileRoute } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { BookmarkIcon, CalendarPlusIcon, UserCheckIcon } from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { EventSections } from '#/components/event-sections'
import { whenSections } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { fetchYourFeed } from '#/lib/curation/functions'
import type { FeedEvent } from '#/lib/curation/feed'

export const Route = createFileRoute('/feed')({
  loader: () => fetchYourFeed(),
  component: YourFeed,
})

function YourFeed() {
  const { signedIn, did, items, degraded } = Route.useLoaderData()

  // Reason badges render per card, so grouping works on the bare events and
  // the reasons are joined back by uri.
  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const timeZone = useViewerTimeZone()
  const sections = useMemo(
    () =>
      whenSections(
        items.map((i: FeedEvent) => i.event),
        new Date(),
        timeZone,
      ),
    [items, timeZone],
  )

  if (!signedIn) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p className="font-medium text-foreground">Your feed is personal.</p>
        <p className="mt-1 text-sm">
          Sign in to save events and follow venues — they show up here.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <p className="text-sm text-muted-foreground">
          Events you saved and venues you follow.
        </p>
        {did && items.length > 0 ? <CalendarExport did={did} /> : null}
      </section>

      {degraded ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Your feed couldn’t be loaded right now.</p>
          <p className="mt-1 text-sm">Refresh to try again.</p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Nothing here yet.</p>
          <p className="mt-1 text-sm">
            Save an event or follow a venue from any{' '}
            <Link to="/" className="underline underline-offset-4">
              event page
            </Link>{' '}
            to build your feed.
          </p>
        </div>
      ) : (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          renderItem={(event) => (
            <div className="flex flex-col gap-1.5">
              <EventCard event={event} timeZone={timeZone} />
              <FeedReasons reasons={reasonsByUri.get(event.uri) ?? []} />
            </div>
          )}
        />
      )}
    </div>
  )
}

// "Add these events to your iCal or Google Calendar" (Saved view, App View
// v0). Both links point calendar apps at the public /api/calendar.ics feed:
// webcal:// opens the system calendar's subscribe flow, and Google Calendar
// takes the same URL via its add-by-URL cid parameter. Origin comes from the
// browser after mount — the subscription URL must match whatever host the
// viewer is on, and reading window during SSR would mismatch hydration.
function CalendarExport({ did }: { did: string }) {
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  if (!origin) return null
  const icsUrl = `${origin}/api/calendar.ics?did=${encodeURIComponent(did)}`
  const webcalUrl = icsUrl.replace(/^https?:\/\//, 'webcal://')
  const googleUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
  return (
    <p className="inline-flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      <CalendarPlusIcon className="size-3.5" aria-hidden />
      Add these events to your{' '}
      <a href={webcalUrl} className="underline underline-offset-4">
        iCal
      </a>{' '}
      or{' '}
      <a
        href={googleUrl}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4"
      >
        Google Calendar
      </a>
    </p>
  )
}

function FeedReasons({ reasons }: { reasons: Array<'saved' | 'following'> }) {
  if (reasons.length === 0) return null
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
      {reasons.includes('saved') ? (
        <span className="inline-flex items-center gap-1">
          <BookmarkIcon className="size-3 fill-current" aria-hidden />
          Saved
        </span>
      ) : null}
      {reasons.includes('following') ? (
        <span className="inline-flex items-center gap-1">
          <UserCheckIcon className="size-3" aria-hidden />
          Following
        </span>
      ) : null}
    </div>
  )
}

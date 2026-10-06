import {
  Link,
  createFileRoute,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { BookmarkIcon, CalendarPlusIcon, UserCheckIcon } from 'lucide-react'
import { ActivityFeed } from '#/components/activity-feed'
import { EventCard } from '#/components/event-card'
import { EventSections } from '#/components/event-sections'
import { SavedPicks, WelcomeNudge } from '#/components/onboarding'
import { Button } from '#/components/ui/button'
import { readPref, writePref } from '#/lib/client-prefs'
import { whenSections } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { forYouQuery } from '#/lib/curation/queries'
import type { ActivityPayload } from '#/lib/activity/types'
import type { FeedEvent } from '#/lib/curation/feed'
import type { FeedPayload } from '#/lib/curation/functions'

export const Route = createFileRoute('/feed')({
  // Primed, not returned: the component reads this out of the query cache, so
  // the hover that preloads this route and the click that follows it are one
  // fetch, and coming back to the tab paints from cache (see forYouQuery).
  // Returning it here would serialize the payload into the SSR response a
  // second time alongside the dehydrated query.
  //
  // fetchQuery, not ensureQueryData, for the same reason /venues/$did uses it:
  // ensureQueryData hands back whatever is in the entry without looking at its
  // staleTime or its invalidation, which would make both of those decorative —
  // a save would paint the pre-write feed, and the answers forYouQuery refuses
  // to keep (a degrade, a session that came back as someone else) would be
  // painted again anyway. fetchQuery still answers from cache inside the
  // staleTime, and still joins a hover's fetch that is already in flight, so
  // the preload is reused exactly as before; past it, this navigation waits for
  // the read instead of showing a feed the viewer knows is wrong.
  //
  // The viewer comes from the root match, which resolves the session for the
  // header on every document anyway, so this adds no work — but it does order
  // this read after it, where the two used to overlap. That costs the cookie
  // read plus one KV GET of getAppSessionUser on a signed-in document load
  // (nothing at all signed out, where the missing cookie short-circuits), and
  // it buys an entry that cannot survive a logout into the next viewer's
  // session. Worth it against a whole duplicate fetchForYou per hover.
  loader: async ({ context, parentMatchPromise }) => {
    const viewerDid = (await parentMatchPromise).loaderData?.did ?? null
    await context.queryClient.fetchQuery(forYouQuery(viewerDid))
  },
  component: ForYou,
})

// For You per App View v0: the personal feed beside the Activity Feed
// column. The column collapses below lg — small screens reach the same
// feed through the bottom nav's Activity tab.
function ForYou() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const { feed, activity } = useSuspenseQuery(forYouQuery(viewerDid)).data
  const timeZone = useViewerTimeZone()
  return (
    <div className="flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-10">
      <YourFeed payload={feed} />
      <ActivityColumn payload={activity} timeZone={timeZone} />
    </div>
  )
}

const ACTIVITY_CLOSED_KEY = 'atoll:activity-feed-closed'

// Closable per the design's ✕. The preference is read after mount (same
// pattern as CalendarExport's origin) so SSR and first client render agree;
// nothing renders until it's known, because painting the open column first
// and then collapsing it would shift the whole page for viewers who closed
// it.
function ActivityColumn({
  payload,
  timeZone,
}: {
  payload: ActivityPayload
  timeZone: string
}) {
  const [closed, setClosed] = useState<boolean | null>(null)
  useEffect(() => {
    setClosed(readPref(ACTIVITY_CLOSED_KEY) === '1')
  }, [])

  function setClosedPersisted(next: boolean) {
    setClosed(next)
    writePref(ACTIVITY_CLOSED_KEY, next ? '1' : null)
  }

  return (
    <aside className="hidden lg:block">
      {closed === null ? null : closed ? (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setClosedPersisted(false)}
          >
            Show activity
          </Button>
        </div>
      ) : (
        <ActivityFeed
          items={payload.items}
          signedIn={payload.signedIn}
          timeZone={timeZone}
          degraded={payload.degraded}
          onClose={() => setClosedPersisted(true)}
        />
      )}
    </aside>
  )
}

function YourFeed({ payload }: { payload: FeedPayload }) {
  const { signedIn, did, items, degraded } = payload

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
    // Signed-out hero per the For You frame; the activity column stays
    // visible beside it because network-wide people-activity is public.
    return (
      <section className="flex flex-col items-start gap-4 py-8">
        <h1 className="font-display text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          Find and share events with your friends.
        </h1>
        <p className="max-w-xl text-muted-foreground">
          Login with an existing Bluesky, Venue or other ATproto account or
          create a new account for tailored feeds, calendar subscriptions and
          event reminders.
        </p>
        <Button asChild className="rounded-full">
          <Link to="/login" search={{ returnTo: '/feed' }}>
            Sign in
          </Link>
        </Button>
      </section>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      {/* For You is the signed-in landing page, so the onboarding entry
          point and the picks it produced must be reachable from here, not
          only from All Events. */}
      <WelcomeNudge />
      <SavedPicks />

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

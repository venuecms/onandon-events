import {
  Link,
  createFileRoute,
  redirect,
  rootRouteId,
  useLoaderData,
  useRouter,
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
import { carriesFilterParams } from '#/lib/events/filter'
import { forYouQuery } from '#/lib/curation/queries'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { ActivityPayload } from '#/lib/activity/types'
import type { FeedEvent } from '#/lib/curation/feed'
import type { FeedPayload } from '#/lib/curation/functions'

export const Route = createFileRoute('/')({
  // For You is the landing page, for everyone: signed in it is the personal
  // feed, signed out the hero beside the public activity column. No cookie
  // read decides that any more (VEN-975) — the page answers both.
  //
  // What the cookie used to buy is now a pure URL question: `/` was the All
  // Events feed, so a link that carries filter params is an All Events
  // destination and carries on to /events with them intact. Nothing in the app
  // links here with a search string, so in practice this is only reached by a
  // URL that predates the move.
  //
  // By href, carrying the query string over as the router parsed it rather
  // than re-serializing the parsed filters: a round trip through `search:`
  // would rebuild the URL out of EventFilters alone and drop everything else
  // (the `?utm_source=` on a shared link, say). /events then canonicalizes
  // whatever it wants to, so a legacy link lands where the same URL typed at
  // /events would. Not byte-for-byte: a repeated key collapses and the hash
  // goes, neither of which either feed has ever meant anything by.
  beforeLoad: ({ location }) => {
    if (carriesFilterParams(location.search)) {
      throw redirect({ href: `/events${location.searchStr}` })
    }
  },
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
  //
  // That ordering now sits on the landing page rather than a secondary tab, so
  // the session read and this one are serial on the app's front door — and
  // signed out it buys SSR nothing (the hero needs no payload, and the
  // activity column beside it is mount-gated). Tracked as its own change
  // (VEN-978): keying this entry correctly is not something to trade away in a
  // nav move.
  loader: async ({ context, parentMatchPromise }) => {
    const viewerDid = (await parentMatchPromise).loaderData?.did ?? null
    await context.queryClient.fetchQuery(forYouQuery(viewerDid))
  },
  component: ForYou,
  errorComponent: ForYouError,
})

// A rejected fetchForYou (the round trip itself failing — the payload's own
// failures come back as `degraded` and render in place) would otherwise hit
// the router's default error box on the landing page: there is no root
// boundary above this. /events keeps its own for the same reason.
function ForYouError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>Your feed couldn’t be loaded right now.</p>
      <Button
        variant="outline"
        className="mt-4 rounded-full"
        onClick={() => {
          void router.invalidate()
          reset()
        }}
      >
        Try again
      </Button>
    </div>
  )
}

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
    // Signed-out hero per the For You frame. The activity column beside it is
    // fetched (network-wide people-activity is public) but paints only from lg
    // up and only after mount, so this is the whole first paint of the landing
    // page for an anonymous visitor — no event content, where `/` used to be
    // the full index for them. Deliberate per the frame; what it costs to
    // fetch anyway is VEN-978.
    //
    // The nudge rides above the hero rather than only on the signed-in feed:
    // this is the page a first-time visitor lands on now, and onboarding is
    // exactly what it offers them — it worked signed out all along (the picks
    // go to the device, and /welcome finishes into the filtered All Events
    // feed), so hiding it here would leave it reachable only from a tab they
    // have no reason to open first.
    return (
      <div className="flex flex-col gap-6">
        <WelcomeNudge />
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
            <Link to="/login" search={{ returnTo: '/' }}>
              Sign in
            </Link>
          </Button>
        </section>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      {/* For You is the landing page, so the onboarding entry point and the
          picks it produced must be reachable from here, not only from All
          Events. */}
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
            <Link to="/events" className="underline underline-offset-4">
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

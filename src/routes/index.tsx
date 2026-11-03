import {
  Link,
  createFileRoute,
  redirect,
  rootRouteId,
  useLoaderData,
  useRouter,
} from '@tanstack/react-router'
import {
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query'
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { BookmarkIcon, UserCheckIcon, UsersIcon } from 'lucide-react'
import { ActivityFeed } from '#/components/activity-feed'
import { DiscoveryRail } from '#/components/discovery-rail'
import { CalendarExport } from '#/components/calendar-export'
import { EventCard } from '#/components/event-card'
import { EventSections } from '#/components/event-sections'
import { SavedPicks, WelcomeNudge } from '#/components/onboarding'
import { ForYouSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { readPref, writePref } from '#/lib/client-prefs'
import { whenSections } from '#/lib/display'
import { LANDING_COLUMNS, LANDING_FEED_GRID } from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { useMediaQuery } from '#/lib/use-media-query'
import { carriesFilterParams } from '#/lib/events/filter'
import { forYouQuery, patchFollowedVenues } from '#/lib/curation/queries'
import { activityQuery } from '#/lib/activity/queries'
import { degradedActivity } from '#/lib/activity/types'
import {
  ACTIVITY_COLUMN_MEDIA,
  activityColumnStatus,
  shouldFetchActivityColumn,
} from '#/lib/activity/column'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { ActivityPayload } from '#/lib/activity/types'
import { feedEmptyHint, feedScopeNote } from '#/lib/curation/feed'
import type { FeedEvent, FeedReason } from '#/lib/curation/feed'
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
  // That ordering used to sit on the landing page's critical path, with the
  // session read and this one serial on the app's front door. Since VEN-996
  // it no longer blocks: this read is started here and not awaited, and
  // SignedInColumns suspends on the same entry under its own boundary, so the
  // shell and the two-column frame flush with the skeleton in them and
  // router-ssr-query streams the feed in behind them. Signed in that takes
  // the heaviest read the document is made of off first byte; signed out the
  // read is skipped outright (VEN-978), because none of it is *rendered*: the
  // hero is the whole feed half and needs no payload, and the activity column
  // beside it is `hidden lg:block` *and* gated on a preference read after
  // mount, so the SSR pass emitted an empty aside however long the loader
  // waited.
  //
  // prefetchQuery rather than fetchQuery, and the rest of what fetchQuery was
  // chosen for is unaffected: prefetchQuery *is* fetchQuery with the result
  // and the rejection dropped, so it still consults the staleTime and the
  // invalidation that ensureQueryData would have ignored, and the hover that
  // preloads this route is still one read with the click after it. The
  // rejection going nowhere is safe because the read that renders is
  // SignedInColumns', and it surfaces to ForYouError.
  //
  // The trade that comes with not awaiting is the one spelled out on
  // /activity's loader: an answer forYouQuery refuses to keep is still
  // *present* in the entry, and useSuspenseQuery suspends only on an empty
  // one — so coming back here can paint it (here, a flash of the signed-out
  // hero at a signed-in viewer) for the length of the read that corrects it.
  // Gating on `isFetching` trades that for a skeleton over a good SSR render
  // on every degraded first document, which is worse.
  //
  // Through `.then` on the parent promise rather than `await`, because the
  // router holds the match until the loader's own promise settles: one
  // `await` here and the document would be back to waiting on the session
  // read, and a second on the payload. This returns before either.
  //
  // Be precise about what that costs, because it is a trade and not free.
  // router-ssr-query dehydrates every query the loader resolved into the
  // streamed document, so the payload did ship — as JSON the markup made no
  // use of, which the column then painted from at hydration. Skipping the
  // read moves that to one client round trip after mount. What it buys is
  // the whole read off TTFB for every anonymous visitor, and off the bill
  // entirely below lg, where the column is never painted at all; what it
  // costs is a desktop column that fills a moment late. The hero is the
  // landing page and the column is beside it, so that is the right way round
  // — and it is what the issue asked for.
  //
  // A loader-only skip would not have been enough: the component called
  // useSuspenseQuery unconditionally, so dropping the await here would only
  // have moved the suspend into render and the read back onto the SSR path.
  // The signed-out page is its own component for that reason.
  //
  // Not the other way out of the serial pair — overlapping this read with the
  // session read — because the viewer is what keys the entry, and forYouQuery
  // refuses to cache a payload that disagrees about who is looking (VEN-861).
  // Starting the fetch before the viewer is known means either caching it
  // under a guessed key or throwing a correct answer away. Signed out the
  // session read short-circuits on the missing cookie anyway, so the overlap
  // was never where the front door's time went.
  loader: ({ context, parentMatchPromise }) => {
    void parentMatchPromise.then((parent) => {
      const viewerDid = parent.loaderData?.did ?? null
      if (viewerDid === null) return
      return context.queryClient.prefetchQuery(forYouQuery(viewerDid))
    })
  },
  component: ForYou,
  // Reached while this route's own component chunk downloads — the loader no
  // longer waits for the payload. The signed-out half of this page needs no
  // payload at all, so the feed is the only thing that can be waiting and its
  // skeleton is the right guess.
  pendingComponent: ForYouSkeleton,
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
        className="mt-4"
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

// Two components under one route, split on the viewer rather than branching
// inside one: only the signed-in half has a payload the document is made of,
// and a single component calling useSuspenseQuery would put that read back on
// the SSR path for the signed-out visitor whatever the loader did (VEN-978).
// Nothing else in here reads the session, so the branch is the first and only
// hook-relevant decision.
function ForYou() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return viewerDid === null ? (
    <SignedOutLanding />
  ) : (
    <SignedInForYou viewerDid={viewerDid} />
  )
}

// The boundary the loader's read lands in. Its fallback is laid out on the
// same grid as the thing it replaces, so the columns beside it do not move
// when the feed arrives.
function SignedInForYou({ viewerDid }: { viewerDid: string }) {
  return (
    <Suspense fallback={<ForYouSkeleton />}>
      <SignedInColumns viewerDid={viewerDid} />
    </Suspense>
  )
}

function SignedInColumns({ viewerDid }: { viewerDid: string }) {
  // Suspends while the loader's read is in flight — which on a cold document
  // is always, since the loader no longer awaits it (VEN-996). Inside the
  // query's window this is still a cache read and paints at once.
  const { data } = useSuspenseQuery(forYouQuery(viewerDid))
  const timeZone = useViewerTimeZone()
  return (
    <div className={LANDING_COLUMNS}>
      {/* Still by payload, not by the DID above: forYouQuery can answer
          signed-out under a signed-in key when session restore degrades (it
          refuses to *cache* that, not to return it), and the page must then
          say what it actually knows. */}
      <YourFeed payload={data.feed} viewerDid={viewerDid} />
      <ActivityColumn payload={data.activity} timeZone={timeZone} />
      {/* The third column (VEN-1032). Handed the feed's follow list so a
          venue followed from a card's pill is not offered here a moment
          later; it fetches everything else for itself. */}
      <DiscoveryRail
        viewerDid={viewerDid}
        followedDids={data.feed.followedDids}
      />
    </div>
  )
}

// Hoisted so the signed-out rail's prop is the same value on every render
// of a page that re-renders per query state — an inline `[]` would be a new
// array each time, and it is a dependency of the rail's suggestion memo.
const EMPTY_DIDS: readonly string[] = []

// Nothing awaited: the hero is static, and the columns beside it fetch their
// own payloads after mount. This is the whole signed-out document.
function SignedOutLanding() {
  const timeZone = useViewerTimeZone()
  return (
    <div className={LANDING_COLUMNS}>
      <SignedOutHero />
      <PublicActivityColumn timeZone={timeZone} />
      {/* Public: the packs and the tag facet are the index's own, and a
          first-time visitor is exactly who the suggestions are for. No
          viewer, so nothing to subtract *and* nobody to follow with — the
          rows link to the venues instead of offering a write that would be
          refused. */}
      <DiscoveryRail viewerDid={null} followedDids={EMPTY_DIDS} />
    </div>
  )
}

const ACTIVITY_CLOSED_KEY = 'atoll:activity-feed-closed'

// Closable per the design's ✕. The preference is read after mount (same
// pattern as CalendarExport's origin) so SSR and first client render agree;
// `null` until then, because painting the open column first and then
// collapsing it would shift the whole page for viewers who closed it.
function useActivityColumnClosed(): [boolean | null, (next: boolean) => void] {
  const [closed, setClosed] = useState<boolean | null>(null)
  useEffect(() => {
    setClosed(readPref(ACTIVITY_CLOSED_KEY) === '1')
  }, [])
  // Stable, so the setter crossing into ActivityAside as a prop is not a new
  // value on every render of a column that re-renders per query state.
  const setClosedPersisted = useCallback((next: boolean) => {
    setClosed(next)
    writePref(ACTIVITY_CLOSED_KEY, next ? '1' : null)
  }, [])
  return [closed, setClosedPersisted]
}

// Signed in: the payload arrived with the feed, in fetchForYou's one round
// trip.
function ActivityColumn({
  payload,
  timeZone,
}: {
  payload: ActivityPayload
  timeZone: string
}) {
  const [closed, setClosed] = useActivityColumnClosed()
  return (
    <ActivityAside
      payload={payload}
      timeZone={timeZone}
      closed={closed}
      onClosedChange={setClosed}
    />
  )
}

// Signed out: the column asks for itself, and only once it knows it will be
// painted — open, and past the breakpoint the aside is hidden below. On a
// phone that is never, so the signed-out landing page costs no reads at all
// rather than moving the SSR one to the client (see activity/column.ts).
//
// Through activityQuery rather than forYouQuery, which answers both columns
// elsewhere on this page: an ActivityPayload is the whole of what this column
// wants, and signed out that is exactly what fetchForYou returns too — its
// feed half is empty by construction (`items: signedIn ? composeFeed(…) : []`)
// — so the two reads do the same work, and the one keyed `activity` is the
// honest name for it. The entry is shared with /activity, which is worth
// little in practice: the bottom nav that links there is `lg:hidden`, so
// outside a typed URL or a resize across the breakpoint, the two regimes
// never overlap. Keying it `for-you` would be a second entry holding the same
// bytes for no reason, not a saving lost.
function PublicActivityColumn({ timeZone }: { timeZone: string }) {
  const [closed, setClosed] = useActivityColumnClosed()
  // `true` where the breakpoint can't be observed at all: a column CSS is
  // painting must not sit empty forever because matchMedia was denied. See
  // useMediaQuery — the cost of guessing wrong is one read for a column the
  // viewer can't see, which is what this page already accepts on the way in.
  const onScreen = useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)
  const wanted = shouldFetchActivityColumn(closed, useOnceOnScreen(onScreen))
  const { data, isError, fetchStatus } = useQuery({
    ...activityQuery(null),
    enabled: wanted,
  })
  // Nothing to show and nothing on its way to change that. `fetchStatus`
  // rather than `isFetching`, because query-core also parks a read at
  // 'paused' — offline, or a retry whose backoff elapsed while the tab was
  // unfocused — where isFetching is false and yet something is still owed.
  // Only 'idle' means the column has been answered as far as it is going to
  // be.
  const settledEmpty = wanted && data === undefined && fetchStatus === 'idle'
  // Meant to have a payload, hasn't got one, and hasn't finished trying. Only
  // this column can be in that state: the signed-in one is handed a payload
  // the loader already awaited.
  const pending = wanted && data === undefined && !settledEmpty
  // The round trip itself failing, as opposed to the payload's own failures,
  // which come back as `degraded`. Signed in that rejects the route loader and
  // ForYouError owns it; here there is no loader to reject, and the column is
  // secondary to a hero that rendered fine — so it degrades in place rather
  // than replacing the landing page. Same panel either way.
  //
  // Only when there is nothing to show, though. query-core keeps the last data
  // through an error and still reports `status: 'error'`, so on `isError`
  // alone a failed background re-read — refetchOnReconnect is on — would
  // replace a column the viewer is reading with "couldn't be loaded". With
  // data in hand the stale answer is the better one, and the next successful
  // read repairs it silently. (`settledEmpty` is not guarding the retry case:
  // a dataless entry's error is cleared the moment the next attempt starts, so
  // isError is already false there.)
  //
  // One local, read by both the column and its announcement: passing the raw
  // `data` to the latter instead left the failure case announcing nothing,
  // since the degrade this builds is the only place the failure is a payload.
  const payload = settledEmpty && isError ? degradedActivity(false) : data
  // Only a column that was actually waited on has something to announce: a
  // return visit inside activityQuery's 30s window paints from cache with
  // `pending` never true, and reporting an item count nobody waited for is the
  // idle-page noise this is meant to avoid. Latched rather than momentary, so
  // the outcome still lands after the wait it followed.
  const waited = useEverTrue(pending)
  return (
    <ActivityAside
      payload={payload}
      pending={pending}
      status={waited ? activityColumnStatus(closed, pending, payload) : ''}
      timeZone={timeZone}
      closed={closed}
      onClosedChange={setClosed}
    />
  )
}

// Latches on: once the column has been on screen, narrowing the window again
// must not re-arm the fetch gate above. `enabled` going false→true refetches a
// stale entry, and a degraded payload is stale on arrival (activityQuery's
// staleTime is 0 for the answers it refuses to keep) — so without this,
// dragging a window back and forth across 1024px re-pays the heaviest read in
// the app on every crossing, uncapped. The same reason refetchOnWindowFocus is
// off there.
//
// Only the viewport is latched. The closed preference re-arms the gate on
// purpose: reopening a column the viewer collapsed is exactly when to go and
// get one.
function useOnceOnScreen(onScreen: boolean | null): boolean | null {
  const everOnScreen = useEverTrue(onScreen === true)
  // Still null before the effect has run, so the gate keeps reading it as
  // "not yet" rather than "no".
  return onScreen === null ? null : onScreen || everOnScreen
}

// Monotonic: true from the first render in which its argument was. Written
// during render rather than in an effect because the value it latches is
// consumed in the same render — and it is idempotent, so a double render
// under StrictMode reaches the same answer.
function useEverTrue(value: boolean): boolean {
  const ever = useRef(false)
  if (value) ever.current = true
  return ever.current
}

function ActivityAside({
  payload,
  pending = false,
  status = '',
  timeZone,
  closed,
  onClosedChange,
}: {
  // Undefined while the column is fetching its own payload, and for as long
  // as it has decided not to.
  payload: ActivityPayload | undefined
  pending?: boolean
  // What the live region should say. Empty for a column that was handed its
  // payload — see the region below.
  status?: string
  timeZone: string
  closed: boolean | null
  onClosedChange: (next: boolean) => void
}) {
  // Assembled in statements rather than a nested ternary in the JSX: the
  // reason each empty case is empty needs a comment, and prettier rewrites
  // comments inside a conditional expression into nonsense.
  let content = null
  if (closed === true) {
    // Collapsed by the viewer, with the way back.
    content = (
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onClosedChange(false)}
        >
          Show activity
        </Button>
      </div>
    )
  } else if (closed === false && (payload !== undefined || pending)) {
    // Open, with a payload or a read on the way to one. The pending case is
    // where "Show activity" leads: before VEN-978 the payload was
    // loader-primed and reopening was instant, and now it is the heaviest
    // read in the app — so the button cannot vanish into a blank column with
    // no way back. ActivityFeed renders both, keeping its header and ✕ in
    // every state so the reveal doesn't reflow.
    content = (
      <ActivityFeed
        items={payload?.items ?? []}
        signedIn={payload?.signedIn ?? false}
        timeZone={timeZone}
        degraded={payload?.degraded ?? false}
        pending={payload === undefined}
        onClose={() => onClosedChange(true)}
      />
    )
  }
  // What is left paints nothing, and shouldn't: `closed === null` is the
  // preference not read yet, where painting the open column and then
  // collapsing it would shift the whole page; and an open column with neither
  // a payload nor a read in flight is one that decided not to fetch — below
  // the breakpoint, where CSS hides this aside anyway.
  return (
    <aside className="hidden lg:block">
      {/* The live region sits out here, above everything that swaps: a region
          inserted together with its own text announces nothing, and every
          element below this is mounted or unmounted by the states it would
          be reporting on. Screen-reader only — the visible "Loading
          activity…" is ActivityFeed's, under the header it will keep, and the
          visible degraded panel's wording is its own.

          Always mounted, and empty unless the caller gave it something to
          say. Only the self-fetching column does: the signed-in one arrives
          with its payload already awaited, so there is no wait to report and
          announcing the item count on every landing-page load would be the
          "narrating an idle page" noise activityColumnStatus exists to
          avoid. */}
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {content}
    </aside>
  )
}

function YourFeed({
  payload,
  viewerDid,
}: {
  payload: FeedPayload
  viewerDid: string
}) {
  const { signedIn, did, items, degraded, friendsDegraded } = payload
  const queryClient = useQueryClient()

  // Reason badges render per card, so grouping works on the bare events and
  // the reasons are joined back by uri.
  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const claimed = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )
  const followed = useMemo(
    () => new Set(payload.followedDids),
    [payload.followedDids],
  )
  // Written into the cached payloads rather than held in local state, for
  // the same reason the event page patches viewerEventStateQuery instead of
  // keeping its own copy: the feed is read out of the query cache, so a
  // navigation away and back remounts this component and local state would
  // lose the follow the viewer just made. patchFollowedVenues is shared with
  // the discovery rail — see it for why this is a patch and not
  // invalidateCuratedFeeds, and why it reaches both entries.
  //
  // Stable, because it is handed to every memoised card on the page.
  const onVenueFollowingChange = useCallback(
    (venueDid: string, following: boolean) => {
      patchFollowedVenues(queryClient, viewerDid, [venueDid], following)
    },
    [queryClient, viewerDid],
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

  // Reached when the payload says signed-out under a signed-in key — a
  // degraded session restore. SignedOutLanding renders the same hero without
  // ever asking for a payload.
  if (!signedIn) return <SignedOutHero />

  return (
    <div className="flex flex-col gap-8">
      {/* For You is the landing page, so the onboarding entry point and the
          picks it produced must be reachable from here, not only from All
          Events. */}
      <WelcomeNudge />
      <SavedPicks />

      {/* The calendar line moved off this row and onto the first section's
          heading, where the frames put it (VEN-1032) — see the
          `headingAside` below. What is left is the scope note, which is
          about the feed as a whole and belongs above it. */}
      <section className="pt-2">
        <p className="text-sm text-muted-foreground">
          {feedScopeNote(friendsDegraded)}
        </p>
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
            to build your feed{feedEmptyHint(friendsDegraded)}.
          </p>
        </div>
      ) : (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          // Two across, not EVENT_GRID's three: this grid sits in one track
          // of a three-column page. See LANDING_FEED_GRID.
          gridClassName={LANDING_FEED_GRID}
          headingAside={did ? <CalendarExport did={did} compact /> : undefined}
          renderItem={(event) => (
            <div className="flex flex-col gap-1.5">
              <EventCard
                event={event}
                timeZone={timeZone}
                claimedName={
                  claimed.has(event.did)
                    ? (claimed.get(event.did) ?? null)
                    : undefined
                }
                venueFollowing={followed.has(event.did)}
                onVenueFollowingChange={onVenueFollowingChange}
              />
              <FeedReasons reasons={reasonsByUri.get(event.uri) ?? []} />
            </div>
          )}
        />
      )}
    </div>
  )
}

// Signed-out hero per the For You frame, and the entire feed half of the
// signed-out landing page: no event content, where `/` used to be the full
// index for an anonymous visitor. Deliberate per the frame — and since it
// needs no payload, it is also what takes the heaviest read in the app off
// the front door's SSR path (VEN-978). The activity column beside it is
// public, but paints only from lg up and only after mount, so it fetches
// itself there instead of being awaited here.
//
// The nudge rides above the hero rather than only on the signed-in feed:
// this is the page a first-time visitor lands on now, and onboarding is
// exactly what it offers them — it worked signed out all along (the picks
// go to the device, and /welcome finishes into the filtered All Events
// feed), so hiding it here would leave it reachable only from a tab they
// have no reason to open first.
function SignedOutHero() {
  return (
    <div className="flex flex-col gap-6">
      <WelcomeNudge />
      <section className="flex flex-col items-start gap-4 py-8">
        {/* 40/48 with no tracking is the design's `text-2XL` step exactly;
            `tracking-tight` was a carry-over from the dark theme and pulls
            this headline in tighter than the frames set it. The smaller
            step below `sm` has no frame of its own — 40px over two lines
            is the widest this gets before the sidebar drops away. */}
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-hero">
          Find and share events with your friends.
        </h1>
        <p className="max-w-xl text-muted-foreground">
          Login with an existing Bluesky, Venue or other ATproto account or
          create a new account for tailored feeds, calendar subscriptions and
          event reminders.
        </p>
        <Button asChild>
          <Link to="/login" search={{ returnTo: '/' }}>
            Sign in
          </Link>
        </Button>
      </section>
    </div>
  )
}

function FeedReasons({ reasons }: { reasons: FeedReason[] }) {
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
      {/* Why a friend's activity put this card here (VEN-1017). "Friends"
          rather than "Friends going": the reason covers interest and posts
          too, and the activity column beside it is where the badge's detail
          — who, and which of the three — actually lives. */}
      {reasons.includes('friends') ? (
        <span className="inline-flex items-center gap-1">
          <UsersIcon className="size-3" aria-hidden />
          Friends
        </span>
      ) : null}
    </div>
  )
}
